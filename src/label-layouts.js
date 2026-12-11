import { PDFDocument, PageSizes, degrees } from 'pdf-lib';

export async function arrangeLabels(labels, layout = 'center') {
  const count = layout === 'center' ? 1 : layout === 'pair' ? 2 : layout === 'grid' ? 4 : Number(layout);
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error('Choose between one and four labels per A4 page.');
  if (!Array.isArray(labels) || !labels.length) throw new Error('At least one shipping label is required.');
  if (labels.length > 80) throw new Error('A maximum of eighty labels can be arranged at once.');
  const output = await PDFDocument.create();
  const columns = count <= 2 ? 1 : 2, rows = Math.ceil(count / columns);
  let target, index = 0;
  for (const label of labels) {
    const bytes = Buffer.from(label, 'base64');
    if (bytes.length > 18_000_000 || bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF label.');
    const source = await PDFDocument.load(bytes);
    if (count > 1 && source.getPageCount() !== 1) throw new Error('Each package must have exactly one label page.');
    if (source.getPageCount() > 10) throw new Error('A label PDF has too many pages.');
    for (const page of source.getPages()) {
      if (index % count === 0) target = output.addPage(PageSizes.A4);
      const embedded = await output.embedPage(page), [width, height] = PageSizes.A4;
      const slotWidth = width / columns, slotHeight = height / rows;
      const cell = index % count, col = cell % columns, row = Math.floor(cell / columns);
      const availableWidth = count === 1 ? width - 48 : slotWidth - 20;
      const availableHeight = count === 1 ? height - 48 : slotHeight - 20;
      const rotation = ((page.getRotation().angle % 360) + 360) % 360;
      if (![0,90,180,270].includes(rotation)) throw new Error('Unsupported label rotation.');
      const rotated = rotation === 90 || rotation === 270;
      const labelWidth = rotated ? embedded.height : embedded.width, labelHeight = rotated ? embedded.width : embedded.height;
      const scale = Math.min(1, availableWidth / labelWidth, availableHeight / labelHeight);
      const offsets = {0:[0,0],90:[0,embedded.width*scale],180:[embedded.width*scale,embedded.height*scale],270:[embedded.height*scale,0]};
      target.drawPage(embedded, {x:col*slotWidth+(slotWidth-labelWidth*scale)/2+offsets[rotation][0],
        y:height-(row+1)*slotHeight+(slotHeight-labelHeight*scale)/2+offsets[rotation][1],
        width:embedded.width*scale,height:embedded.height*scale,rotate:degrees(-rotation)});
      index++;
    }
  }
  if (output.getPageCount() > 40) throw new Error('Too many output pages.');
  return Buffer.from(await output.save());
}
