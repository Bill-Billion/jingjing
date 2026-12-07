'use strict';

const { createHash, createHmac } = require('node:crypto');

function encode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}

function hmac(key, message) {
  return createHmac('sha256',key).update(message).digest();
}

// TOS V4 query signing. The Node SDK does not expose signed Content-Length for UploadPart.
function signTosUrl({bucket,endpoint,region,accessKeyId,accessKeySecret,stsToken},
  {key,method,expires,issued,uploadId,number,size}) {
  const host = bucket + '.' + endpoint;
  const path = '/' + key.split('/').map(encode).join('/');
  const dateTime = new Date(issued).toISOString().replace(/[-:]|\.\d{3}/g,'');
  const date = dateTime.slice(0,8);
  const scope = [date,region,'tos','request'].join('/');
  const algorithm = 'TOS4-HMAC-SHA256';
  const headers = {host};
  const parameters = {
    'X-Tos-Algorithm':algorithm,
    'X-Tos-Credential':accessKeyId + '/' + scope,
    'X-Tos-Date':dateTime,
    'X-Tos-Expires':expires,
  };
  if (method === 'PUT') {
    headers['content-length'] = size;
    parameters.partNumber = number;
    parameters.uploadId = uploadId;
  }
  if (stsToken) parameters['X-Tos-Security-Token'] = stsToken;

  const headerNames = Object.keys(headers).sort();
  const signedHeaders = headerNames.join(';');
  parameters['X-Tos-SignedHeaders'] = signedHeaders;
  const query = Object.keys(parameters).sort().map(name=>encode(name) + '=' + encode(parameters[name])).join('&');
  const canonicalHeaders = headerNames.map(name=>name + ':' + headers[name] + '\n').join('');
  const canonicalRequest = [method,path,query,canonicalHeaders,signedHeaders,'UNSIGNED-PAYLOAD'].join('\n');
  const requestHash = createHash('sha256').update(canonicalRequest).digest('hex');
  const signingKey = [date,region,'tos','request'].reduce(hmac,accessKeySecret);
  const signature = hmac(signingKey,[algorithm,dateTime,scope,requestHash].join('\n')).toString('hex');
  return 'https://' + host + path + '?' + query + '&X-Tos-Signature=' + signature;
}

module.exports = { signTosUrl };
