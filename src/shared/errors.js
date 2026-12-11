export function networkFailureCode(error) {
  if (Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599) return 'HTTP_' + error.status;
  const code = error?.cause?.code || error?.code || error?.name || 'UnknownError';
  return /^[A-Za-z0-9_]+$/.test(code) ? code : 'UnknownError';
}
