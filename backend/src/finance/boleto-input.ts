export const MAX_BOLETO_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const BOLETO_PROMPT =
  'Leia este boleto brasileiro. Extraia somente os dados visíveis, não invente valores. Retorne JSON conforme o schema: descrição do beneficiário, valor em reais, vencimento ISO YYYY-MM-DD, linha digitável e confiança de 0 a 1. Se um campo não estiver legível, use string vazia ou null.';

export type BoletoFileData = {
  mimeType: string;
  data: string;
  dataUrl: string;
};

type BoletoInputContent =
  | { type: 'input_image'; image_url: string; detail: 'original' }
  | { type: 'input_file'; filename: 'boleto.pdf'; file_data: string; detail: 'high' };

type GeminiBoletoResponse = {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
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
  parseBoletoFileData(dataUrl);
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

export function createBoletoInputContent(fileDataUrl: unknown): BoletoInputContent {
  const file = parseBoletoFileData(fileDataUrl);
  if (file.mimeType === 'application/pdf') {
    return { type: 'input_file', filename: 'boleto.pdf', file_data: file.dataUrl, detail: 'high' };
  }

  return { type: 'input_image', image_url: file.dataUrl, detail: 'original' };
}

export function createGeminiBoletoRequest(fileDataUrl: unknown) {
  const file = parseBoletoFileData(fileDataUrl);
  return {
    contents: [
      {
        parts: [
          { text: BOLETO_PROMPT },
          { inlineData: { mimeType: file.mimeType, data: file.data } },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          description: { type: 'STRING' },
          amount: { type: 'NUMBER', nullable: true },
          dueDate: { type: 'STRING', nullable: true },
          digitableLine: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['description', 'amount', 'dueDate', 'digitableLine', 'confidence'],
      },
    },
  };
}

export function parseGeminiBoletoResponse(payload: unknown): unknown {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('O Gemini retornou uma resposta inválida.');
  }

  const response = payload as GeminiBoletoResponse;
  const candidate = response.candidates?.[0];
  const output = candidate?.content?.parts?.find((part) => part.text)?.text;
  if (!output) {
    const reason =
      response.promptFeedback?.blockReason ??
      (candidate?.finishReason && candidate.finishReason !== 'STOP'
        ? candidate.finishReason
        : undefined);
    throw new Error(
      reason
        ? `O Gemini não conseguiu interpretar o boleto (${reason}). Tente outra foto ou PDF mais nítido.`
        : 'O Gemini não retornou dados do boleto. Tente outra foto ou PDF mais nítido.',
    );
  }

  try {
    return JSON.parse(output) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('O Gemini retornou dados em formato inválido. Tente novamente.');
    }
    throw error;
  }
}
