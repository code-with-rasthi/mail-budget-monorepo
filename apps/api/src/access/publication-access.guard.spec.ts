import { type ExecutionContext } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
  Reflector,
} from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSION_KEY, type Membership } from './access.decorators.js';
import type { Permission } from './permissions.js';
import { PublicationAccessGuard } from './publication-access.guard.js';

const PUB_ID = '01900000-0000-7000-8000-000000000001';
const USER_ID = '01900000-0000-7000-8000-000000000002';

function makeContext(opts: {
  publicationId?: string;
  userId?: string;
  permission?: Permission;
  isPublic?: boolean;
}) {
  const req: {
    params: Record<string, string>;
    user?: { id: string };
    membership?: Membership;
  } = {
    params: opts.publicationId ? { publicationId: opts.publicationId } : {},
    ...(opts.userId ? { user: { id: opts.userId } } : {}),
  };
  const handler = function testHandler() {};
  class TestController {}
  const reflector = {
    getAllAndOverride: vi.fn((key: string) => {
      if (key === PERMISSION_KEY) return opts.permission;
      if (key === IS_PUBLIC) return opts.isPublic;
      return undefined;
    }),
  } as unknown as Reflector;
  const ctx = {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, req, reflector };
}

function normalizePaths(meta: unknown): string[] {
  if (typeof meta === 'string') return [meta];
  if (Array.isArray(meta))
    return meta.filter((p): p is string => typeof p === 'string');
  return [''];
}

function joinPath(prefix: string, route: string): string {
  return [prefix, route]
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

describe('PublicationAccessGuard', () => {
  it('refuses a non-public :publicationId route without @RequirePermission', async () => {
    const findUnique = vi.fn();
    const prisma = {
      publicationMember: { findUnique },
    } as unknown as PrismaService;
    const { ctx, reflector } = makeContext({
      publicationId: PUB_ID,
      userId: USER_ID,
    });
    const guard = new PublicationAccessGuard(reflector, prisma);

    await expect(guard.canActivate(ctx)).rejects.toThrow(/@RequirePermission/);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('allows a @Public :publicationId route without @RequirePermission', async () => {
    const findUnique = vi.fn();
    const prisma = {
      publicationMember: { findUnique },
    } as unknown as PrismaService;
    const { ctx, reflector } = makeContext({
      publicationId: PUB_ID,
      isPublic: true,
    });
    const guard = new PublicationAccessGuard(reflector, prisma);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('refuses @RequirePermission on a route without :publicationId', async () => {
    const prisma = {
      publicationMember: { findUnique: vi.fn() },
    } as unknown as PrismaService;
    const { ctx, reflector } = makeContext({
      userId: USER_ID,
      permission: 'publication.read',
    });
    const guard = new PublicationAccessGuard(reflector, prisma);

    await expect(guard.canActivate(ctx)).rejects.toThrow(/:publicationId/);
  });

  it('refuses an active member without the declared permission', async () => {
    const findUnique = vi.fn().mockResolvedValue({
      publicationId: PUB_ID,
      role: 'WRITER',
      status: 'ACTIVE',
      publication: { deletedAt: null },
    });
    const prisma = {
      publicationMember: { findUnique },
    } as unknown as PrismaService;
    const { ctx, req, reflector } = makeContext({
      publicationId: PUB_ID,
      userId: USER_ID,
      permission: 'publication.update',
    });
    const guard = new PublicationAccessGuard(reflector, prisma);

    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
    expect(req.membership).toBeUndefined();
  });
});

describe('Registered publication route permission metadata', () => {
  const savedEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_SECRET: process.env.JWT_SECRET,
  };

  afterAll(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('declares @RequirePermission on every non-public :publicationId route', async () => {
    process.env.DATABASE_URL ??=
      'postgresql://unused:unused@127.0.0.1:1/unused';
    process.env.JWT_SECRET ??= 'test-secret-of-at-least-32-characters-long';
    const { AppModule } = await import('../app.module.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    try {
      const discovery = moduleRef.get(DiscoveryService);
      const scanner = moduleRef.get(MetadataScanner);
      const reflector = moduleRef.get(Reflector);

      const missingPermission: string[] = [];
      const misplacedPermission: string[] = [];
      let checkedPublicationRoutes = 0;

      for (const wrapper of discovery.getControllers()) {
        const instance = wrapper.instance as object | null | undefined;
        const metatype = wrapper.metatype;
        if (!instance || !metatype) continue;
        const controllerPaths = normalizePaths(
          Reflect.getMetadata(PATH_METADATA, metatype),
        );
        const prototype = Object.getPrototypeOf(instance) as object;

        for (const methodName of scanner.getAllMethodNames(prototype)) {
          const handler = (prototype as Record<string, unknown>)[methodName];
          if (typeof handler !== 'function') continue;
          if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined)
            continue;

          const handlerPaths = normalizePaths(
            Reflect.getMetadata(PATH_METADATA, handler),
          );
          const fullPaths = controllerPaths.flatMap((prefix) =>
            handlerPaths.map((route) => joinPath(prefix, route)),
          );
          const targets = [handler, metatype];
          const isPublic = Boolean(
            reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets),
          );
          const permission = reflector.getAllAndOverride<
            Permission | undefined
          >(PERMISSION_KEY, targets);

          for (const path of fullPaths) {
            const hasPublicationParam = /(^|\/):publicationId(\/|$)/.test(path);
            const route = `${metatype.name}.${methodName} (${path})`;
            if (hasPublicationParam && !isPublic) {
              checkedPublicationRoutes += 1;
              if (!permission) missingPermission.push(route);
            } else if (!hasPublicationParam && permission) {
              misplacedPermission.push(route);
            }
          }
        }
      }

      expect(checkedPublicationRoutes).toBeGreaterThan(0);
      expect(missingPermission).toEqual([]);
      expect(misplacedPermission).toEqual([]);
    } finally {
      await moduleRef.close();
    }
  }, 20_000);
});
