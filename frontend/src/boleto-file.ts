const MAX_BOLETO_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_BOLETO_IMAGE_WIDTH = 1800;

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob
        ? resolve(blob)
        : reject(new Error('Não foi possível otimizar a foto.')),
      'image/jpeg',
      0.82,
    );
  });
}

export async function createBoletoFileDataUrl(file: File): Promise<string> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_BOLETO_FILE_SIZE_BYTES) {
      throw new Error('O PDF deve ter no máximo 10 MB.');
    }

    return (await readAsDataUrl(file)).replace(
      /^data:[^;]*;base64,/,
      'data:application/pdf;base64,',
    );
  }

  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione uma foto, imagem ou PDF válido.');
  }
  if (file.size > MAX_BOLETO_FILE_SIZE_BYTES) {
    throw new Error('O arquivo deve ter no máximo 10 MB.');
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, {
      resizeWidth: MAX_BOLETO_IMAGE_WIDTH,
      resizeQuality: 'high',
    });
  } catch {
    throw new Error(
      'O celular não conseguiu processar essa foto. Tente uma imagem menor ou tire uma nova foto do boleto.',
    );
  }

  const canvas = document.createElement('canvas');
  try {
    if (!bitmap) {
      throw new Error('Não foi possível preparar a foto para leitura.');
    }
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Não foi possível preparar a foto para leitura.');
    }

    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    bitmap = null;

    const compressed = await canvasToJpeg(canvas);
    canvas.width = 0;
    canvas.height = 0;
    if (compressed.size > MAX_BOLETO_FILE_SIZE_BYTES) {
      throw new Error('A foto otimizada ainda ficou muito grande. Tire uma nova foto mais próxima do boleto.');
    }
    return await readAsDataUrl(compressed);
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error('Não foi possível otimizar a foto do boleto.');
  } finally {
    bitmap?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
