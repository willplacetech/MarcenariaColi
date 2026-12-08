export const MAX_BOLETO_FILE_SIZE_BYTES = 10 * 1024 * 1024;

export type BoletoFileData = {
  mimeType: string;
  data: string;
  dataUrl: string;
};

export function createBoletoFileDataUrl(file: {
  mimeType: string;
  name: string;
  buffer: Buffer;
}): string {
  if (file.buffer.byteLength > MAX_BOLETO_FILE_SIZE_BYTES) {
    throw new RangeError('O arquivo deve ter no máximo 10 MB.');
  }

  const mimeType =
    file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.name)
      ? 'application/pdf'
      : file.mimeType;
  if (mimeType !== 'application/pdf' && !mimeType.startsWith('image/')) {
    throw new RangeError('Envie uma foto, imagem ou PDF válido do boleto.');
  }

  const dataUrl = `data:${mimeType};base64,${file.buffer.toString('base64')}`;
  return dataUrl;
}

export function parseBoletoFileData(fileDataUrl: unknown): BoletoFileData {
  if (typeof fileDataUrl !== 'string') {
    throw new RangeError('Envie uma foto, imagem ou PDF válido do boleto.');
  }

  const match = /^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(fileDataUrl);
  if (!match || match[2].length % 4 !== 0) {
    throw new RangeError('Envie uma foto, imagem ou PDF válido do boleto.');
  }

  const base64 = match[2];
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const fileSizeBytes = (base64.length / 4) * 3 - padding;
  if (fileSizeBytes > MAX_BOLETO_FILE_SIZE_BYTES) {
    throw new RangeError('O arquivo deve ter no máximo 10 MB.');
  }

  return { mimeType: match[1], data: base64, dataUrl: fileDataUrl };
}