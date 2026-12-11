import { createServer } from 'node:http';
import { operationsHandler } from '../operations.js';

export function startHealthServer({ operations, token, status, port = 0, host = '127.0.0.1' }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Health server port must be an integer between 0 and 65535');
  }
  const server = createServer(operationsHandler({ operations, token, status }));
  server.listen(port, host);
  return server;
}
