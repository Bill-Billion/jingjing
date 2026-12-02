import assert from 'node:assert/strict'

export async function verifyArtistRecordReference(page, id) {
  const record = page.getByTestId('artists-record-id')
  await record.waitFor({ state: 'attached' })
  const expected = id.slice(0, 8) + '…' + id.slice(-4)
  assert.equal(await record.locator('.identifier').textContent(), expected)

  const details = record.locator('xpath=ancestor::details[1]')
  if (await details.getAttribute('open') === null) {
    await details.locator(':scope > summary').click()
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin,
  })
  await record.getByRole('button', { name: '复制记录编号', exact: true }).click()
  await page.waitForFunction(
    async (expectedId) => await navigator.clipboard.readText() === expectedId,
    id,
  )
}

