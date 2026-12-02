'use strict';
const { openDatabase } = require('../infrastructure/database');
const { status } = require('../infrastructure/database/migrator');
const { createJobRepository } = require('../infrastructure/jobs/repository');
const { createWorker } = require('./runner');
const handlers = require('./handlers');

async function main() {
  // Fail visibly until a real domain handler exists; an idle empty process is not readiness evidence.
  if (handlers.size === 0 && process.env.COLLECTION_WORKER_ENABLED !== 'true' && process.env.MEDIA_WORKER_ENABLED !== 'true' && process.env.PRIVACY_WORKER_ENABLED !== 'true' && process.env.PRODUCTION_WORKER_ENABLED !== 'true' && process.env.OPERATIONS_WORKER_ENABLED !== 'true' && process.env.STOCK_WORKER_ENABLED !== 'true' && process.env.AUDITION_WORKER_ENABLED !== 'true' && process.env.WALLET_WORKER_ENABLED !== 'true' && process.env.PM04_PORTRAIT_WORKER_ENABLED !== 'true') throw Object.assign(new Error('No enabled domain handlers'), { code: 'WORKER_NOT_READY' });
  const db = await openDatabase();
  let worker, deadline;
  const stop = () => {
    worker?.stop();
    if (!deadline) deadline = setTimeout(() => process.exit(1), 30000).unref();
  };
  try {
    const schema = await status(db);
    if (schema.migrations.some((m) => m.status !== 'APPLIED')) throw Object.assign(new Error('Migrations required'), { code: 'WORKER_SCHEMA_NOT_READY' });
    if(!await require('../infrastructure/database/recovery-guard').recoveryAllowed(db))throw Object.assign(new Error('Restored database requires independent review'),{code:'RESTORE_REVIEW_REQUIRED'});
    const enabled = new Map(handlers);
    if(process.env.COLLECTION_WORKER_ENABLED==='true')for(const [name,handler] of require('../modules/collections/retention').createCollectionHandlers(db,{env:process.env}))enabled.set(name,handler);
    if(process.env.MEDIA_WORKER_ENABLED==='true')for(const [name,handler] of require('../modules/media/service').createMediaHandlers(db,{env:process.env}))enabled.set(name,handler);
    if(process.env.PRIVACY_WORKER_ENABLED==='true')for(const [name,handler] of require('../modules/privacy/erasure').createPrivacyHandlers(db,{env:process.env}))enabled.set(name,handler);
    if (process.env.PRODUCTION_WORKER_ENABLED === 'true') for (const [name,handler] of require('../modules/production/handlers').createProductionHandlers(db,{env:process.env})) enabled.set(name,handler);
    if (process.env.PRODUCTION_WORKER_ENABLED === 'true') for (const [name,handler] of require('../modules/production/acceptance-handler').createCustomizationAcceptanceHandlers(db,{env:process.env})) enabled.set(name,handler);
    if (process.env.OPERATIONS_WORKER_ENABLED === 'true') for (const [name,handler] of require('../modules/operations/reports').createOperationsHandlers(db)) enabled.set(name,handler);
    if (process.env.STOCK_WORKER_ENABLED === 'true') for (const [name,handler] of require('../modules/stock/acceptance-handler').createStockAcceptanceHandlers(db,{env:process.env})) enabled.set(name,handler);
    if (process.env.AUDITION_WORKER_ENABLED === 'true') for (const [name,handler] of require('../modules/auditions/acceptance-handler').createAuditionHandlers(db,{env:process.env})) enabled.set(name,handler);
    if(process.env.ENGAGEMENT_WORKER_ENABLED==='true')for(const [name,handler] of require('../modules/engagement/jobs').createEngagementHandlers(db))enabled.set(name,handler);
    if(process.env.WALLET_WORKER_ENABLED==='true'){const wallet=require('../modules/wallet/jobs');await wallet.seed(db);for(const [name,handler] of wallet.createWalletHandlers(db))enabled.set(name,handler);}
    if (process.env.PM04_PORTRAIT_WORKER_ENABLED === 'true') {
      const env=process.env;
      const provider=require('../modules/phase3/portrait-provider').createPortraitProvider(db,env);
      const storage=require('../modules/phase3/storage').createStorage(db,env);
      const moderation=require('../modules/media/moderation-provider').createModerationProvider(db,env);
      for (const [name,handler] of require('../modules/phase3/portraits').createPortraitHandlers({db,provider,storage,moderation})) enabled.set(name,handler);
    }
    worker = createWorker({ repository: createJobRepository(db), handlers:enabled, log: (record) => console.log(JSON.stringify(record)) });
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    await worker.run();
  } finally {
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
    if (deadline) clearTimeout(deadline);
    await db.close();
  }
}
if (require.main === module) main().catch((error) => {
  console.error(JSON.stringify({ event: 'worker_start_or_run_failed', code: /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'WORKER_FAILED' }));
  process.exitCode = 1;
});
module.exports = { main };
