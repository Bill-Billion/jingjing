'use strict';

function jpegDimensions(bytes) {
  if (bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217) return null;
  let offset=2;
  while (offset+8<bytes.length) {
    if (bytes[offset++]!==255) return null;
    while (bytes[offset]===255) offset++;
    const type=bytes[offset++];
    if (type===218||offset+2>bytes.length) break;
    const length=bytes.readUInt16BE(offset);
    if (length<2||offset+length>bytes.length) return null;
    if ([192,193,194].includes(type)&&length>=8) return [bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3)];
    offset+=length;
  }
  return null;
}

function pngDimensions(bytes) {
  if(bytes.length<33||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
    ||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR')return null;
  return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
}

module.exports={jpegDimensions,pngDimensions};
