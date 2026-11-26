import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
export interface AuthRequest extends Request { userId?: string; }
export function requireAuth(request: AuthRequest, response: Response, next: NextFunction) { const header = request.headers.authorization; if (!header?.startsWith('Bearer ')) return response.status(401).json({ message: 'Autenticação necessária.' }); try { const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET ?? 'development-secret') as { userId: string }; request.userId = payload.userId; next(); } catch { return response.status(401).json({ message: 'Sessão expirada. Entre novamente.' }); } }
