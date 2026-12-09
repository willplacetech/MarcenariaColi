import { User } from '../models/User.js';

// Resolve o dono dos dados de um usuário: se o usuário pertence a uma base
// compartilhada (sharedOwnerId preenchido), todos os seus dados vivem sob o
// dono compartilhado; caso contrário, o dono é o próprio usuário. Usuário
// inexistente (ou id inválido) devolve o próprio id, sem quebrar a rota.
export async function resolveOwnerId(userId: string): Promise<string> {
  if (!userId) return userId;
  try {
    const user = await User.findById(userId).select('sharedOwnerId').lean();
    return user?.sharedOwnerId?.trim() || userId;
  } catch {
    return userId;
  }
}
