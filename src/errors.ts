export type FieldError = { path: string; code: string; message: string };
export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: FieldError[], public retryAfter?: number, public poolRevision?: number) { super(message); }
}
export const invalidLink = () => new AppError(400, 'INVALID_OR_EXPIRED_LINK', 'Este link é inválido ou expirou. Solicite uma nova ativação.');
export const unavailable = () => new AppError(503, 'SERVICE_UNAVAILABLE', 'Serviço temporariamente indisponível. Tente novamente.');
