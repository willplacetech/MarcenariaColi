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
export const BOLETO_PROMPT =
  'Você é um leitor de boletos bancários brasileiros.\n' +
  'Analise esta imagem e retorne APENAS um JSON com:\n' +
  'linha_digitavel, codigo_barras, valor, vencimento, beneficiario.\n' +
  'Se não conseguir ler, retorne {"erro": "nao_identificado"}';

export type ParsedBoleto = {
  description: string;
  amount: number | null;
  dueDate: string | null;
  digitableLine: string;
  barcode: string;
};

export function createGeminiBoletoRequest(fileDataUrl: string) {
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
    generationConfig: { responseMimeType: 'application/json' },
  };
}

export function createBoletoInputContent(fileDataUrl: string) {
  const file = parseBoletoFileData(fileDataUrl);
  if (file.mimeType === 'application/pdf') {
    return {
      type: 'input_file',
      filename: 'boleto.pdf',
      file_data: file.dataUrl,
      detail: 'high',
    };
  }
  return { type: 'input_image', image_url: file.dataUrl, detail: 'high' };
}

function parseAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return null;
  // "1.234,56" (pt-BR) e "1234.56" são aceitos.
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function parseDueDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

export function parseBoletoAiText(text: string): ParsedBoleto {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new Error('A IA respondeu em formato inválido. Preencha os dados manualmente.');
  }
  if (data.erro === 'nao_identificado') {
    throw new Error('Boleto não identificado na imagem. Tente outra foto ou preencha manualmente.');
  }
  return {
    description: typeof data.beneficiario === 'string' ? data.beneficiario.trim() : '',
    amount: parseAmount(data.valor),
    dueDate: parseDueDate(data.vencimento),
    digitableLine: typeof data.linha_digitavel === 'string' ? data.linha_digitavel : '',
    barcode: typeof data.codigo_barras === 'string' ? data.codigo_barras : '',
  };
}

export function parseGeminiBoletoResponse(payload: unknown): ParsedBoleto {
  const body = (payload ?? {}) as Record<string, any>;
  const blockReason = body.promptFeedback?.blockReason;
  if (blockReason) {
    throw new Error(`A leitura do boleto foi bloqueada pelo provedor de IA (${blockReason}).`);
  }
  const parts = body.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('')
    : '';
  if (!text) {
    throw new Error('A IA respondeu em formato inválido. Preencha os dados manualmente.');
  }
  return parseBoletoAiText(text);
}

export function parseOpenAiBoletoResponse(payload: unknown): ParsedBoleto {
  const body = (payload ?? {}) as Record<string, any>;
  if (typeof body.output_text === 'string' && body.output_text) {
    return parseBoletoAiText(body.output_text);
  }
  const output = Array.isArray(body.output) ? body.output : [];
  const text = output
    .flatMap((item: any) => (Array.isArray(item?.content) ? item.content : []))
    .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
    .join('');
  if (!text) {
    throw new Error('A IA respondeu em formato inválido. Preencha os dados manualmente.');
  }
  return parseBoletoAiText(text);
}
