import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createProductImageUploader } from '../src/product-image-upload.js';

test('product image uploader signs and stores Telegram photo on Cloudinary',async()=>{
  let request;
  const telegramClient={downloadFile:async id=>{assert.equal(id,'photo-id');return {buffer:Buffer.from('image-bytes'),mimeType:'image/jpeg'};}};
  const uploader=createProductImageUploader({
    telegramClient,cloudName:'demo-cloud',apiKey:'key-123',apiSecret:'secret-456',now:()=>1700000000000,
    fetchImpl:async(url,options)=>{request={url,options};return Response.json({secure_url:'https://res.cloudinary.com/demo-cloud/image/upload/product.jpg'});}
  });
  assert.equal(await uploader('photo-id'),'https://res.cloudinary.com/demo-cloud/image/upload/product.jpg');
  assert.equal(request.url,'https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
  const form=request.options.body;
  assert.equal(form.get('api_key'),'key-123');
  assert.equal(form.get('timestamp'),'1700000000');
  assert.equal(form.get('folder'),'jumia-vendor-bot/products');
  assert.equal(form.get('signature'),createHmac('sha1','secret-456').update('folder=jumia-vendor-bot/products&timestamp=1700000000').digest('hex'));
});

test('product image uploader rejects missing credentials and non-image data',async()=>{
  const missing=createProductImageUploader({telegramClient:{downloadFile:async()=>({buffer:Buffer.from('x'),mimeType:'image/jpeg'})}});
  await assert.rejects(missing('id'),/not configured/);
  const uploader=createProductImageUploader({
    telegramClient:{downloadFile:async()=>({buffer:Buffer.from('x'),mimeType:'application/pdf'})},
    cloudName:'demo',apiKey:'key',apiSecret:'secret'
  });
  await assert.rejects(uploader('id'),/JPG, PNG/);
});

test('product image uploader rejects non-Cloudinary or insecure result URLs',async()=>{
  const uploader=createProductImageUploader({
    telegramClient:{downloadFile:async()=>({buffer:Buffer.from('x'),mimeType:'image/jpeg'})},
    cloudName:'demo',apiKey:'key',apiSecret:'secret',
    fetchImpl:async()=>Response.json({secure_url:'https://attacker.example/photo.jpg'})
  });
  await assert.rejects(uploader('id'),/unsafe image address/);
});
