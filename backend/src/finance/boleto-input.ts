const MAX_BOLETO_FILE_SIZE_BYTES = 10 * 1024 * 1024;

type BoletoInputContent =
  | { type: 'input_image'; image_url: string; detail: 'original' }
  | { type: 'input_file'; filename: 'boleto.pdf'; file_data: string; detail: 'high' };

export function createBoletoInputContent(fileDataUrl: unknown): BoletoInputContent {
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

  if (match[1] === 'application/pdf') {
    return { type: 'input_file', filename: 'boleto.pdf', file_data: fileDataUrl, detail: 'high' };
  }

  return { type: 'input_image', image_url: fileDataUrl, detail: 'original' };
}
