import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import ipaddr from 'ipaddr.js';

/**
 * Makes `req.ip` the visitor's real address, for rate limits and saved sign-ins.
 *
 * On live, every visitor arrives through cloudflared, which runs next to the API and so
 * connects from this machine's own address (infra/lib/app-stack.ts). Cloudflare sets
 * CF-Connecting-IP itself, whatever the visitor sent. X-Forwarded-For is not used: it
 * keeps what the visitor put in it. On any other connection the header could be made up,
 * so it is ignored. Behind a load balancer this check would have to change.
 */
export function useVisitorIp(req: Request, _res: Response, next: NextFunction) {
  const visitor = req.headers['cf-connecting-ip'];
  if (
    typeof visitor === 'string' &&
    isIP(visitor) &&
    isLoopback(req.socket.remoteAddress)
  )
    // Express reads `ip` through a getter, so a plain assignment would be lost.
    Object.defineProperty(req, 'ip', { value: visitor, configurable: true });
  next();
}

function isLoopback(address: string | undefined) {
  // process() also unwraps ::ffff:127.0.0.1, which Node reports for IPv4 connections.
  return (
    address !== undefined &&
    ipaddr.isValid(address) &&
    ipaddr.process(address).range() === 'loopback'
  );
}
