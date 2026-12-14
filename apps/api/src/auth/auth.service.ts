import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { OAuthProvider } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LoginInput, SignUpInput } from './auth.schemas.js';
import type { OAuthProfile, ProviderName } from './oauth-providers.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';
import { AssetsService } from '../assets/assets.service.js';
import { REFRESH_TOKEN_TTL_MS, TokenService } from './token.service.js';

export interface ClientInfo {
  userAgent?: string;
  ipAddress?: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

const PROVIDER_ENUM: Record<ProviderName, OAuthProvider> = {
  google: OAuthProvider.GOOGLE,
};

/** Sign-in, sessions and the current user. */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly assets: AssetsService,
  ) {}

  /**
   * Finds or creates the user for an OAuth profile. Sign-up and sign-in are the
   * same step. An existing account with the same email is linked only when the
   * provider has verified that email, so nobody can take over an account by
   * adding someone else's address to their provider profile.
   */
  async signInWithOAuth(
    provider: ProviderName,
    profile: OAuthProfile,
  ): Promise<{ userId: string; isNewUser: boolean }> {
    const providerEnum = PROVIDER_ENUM[provider];
    const email = profile.email.trim().toLowerCase();
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const linked = await tx.oAuthAccount.findUnique({
        where: {
          provider_providerAccountId: {
            provider: providerEnum,
            providerAccountId: profile.providerAccountId,
          },
        },
      });
      if (linked) {
        await tx.user.update({
          where: { id: linked.userId },
          data: { lastLoginAt: now },
        });
        return { userId: linked.userId, isNewUser: false };
      }

      if (!profile.emailVerified) {
        throw new UnauthorizedException(
          `Your ${provider} email address is not verified`,
        );
      }

      const existing = await tx.user.findUnique({ where: { email } });
      const user =
        existing ??
        (await tx.user.create({
          data: {
            email,
            name: profile.name,
            avatarUrl: profile.avatarUrl,
            emailVerifiedAt: now,
          },
        }));

      await tx.oAuthAccount.create({
        data: {
          userId: user.id,
          provider: providerEnum,
          providerAccountId: profile.providerAccountId,
        },
      });
      // Someone may have signed up with this email and a password without
      // owning the inbox (we don't verify sign-up emails yet). Google has now
      // proven who owns it, so drop that password and its sessions.
      const unverifiedPassword =
        existing?.passwordHash && !existing.emailVerifiedAt;
      if (unverifiedPassword) {
        await tx.session.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          ...(unverifiedPassword ? { passwordHash: null } : {}),
          lastLoginAt: now,
          emailVerifiedAt: user.emailVerifiedAt ?? now,
          name: user.name ?? profile.name,
          avatarUrl: user.avatarUrl ?? profile.avatarUrl,
        },
      });
      return { userId: user.id, isNewUser: !existing };
    });
  }

  /** Creates an account with email and password. */
  async signUpWithPassword(input: SignUpInput): Promise<{ userId: string }> {
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          email: input.email,
          name: input.name ?? null,
          passwordHash,
          lastLoginAt: new Date(),
        },
      });
      return { userId: user.id };
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException(
          'An account with this email already exists. Log in instead.',
        );
      }
      throw err;
    }
  }

  /** Checks email and password. The same error for a wrong email or a wrong password. */
  async loginWithPassword(input: LoginInput): Promise<{ userId: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, passwordHash: true },
    });
    const ok = await verifyPassword(
      input.password,
      user?.passwordHash ?? DUMMY_HASH,
    );
    if (!user?.passwordHash || !ok) {
      throw new UnauthorizedException('Incorrect email or password');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return { userId: user.id };
  }

  /** Starts a session (one per signed-in device) and returns its tokens. */
  async createSession(
    userId: string,
    client: ClientInfo,
  ): Promise<IssuedTokens> {
    const refreshToken = this.tokens.newRefreshToken();
    const session = await this.prisma.session.create({
      data: {
        userId,
        refreshTokenHash: this.tokens.hash(refreshToken),
        userAgent: client.userAgent?.slice(0, 512),
        ipAddress: client.ipAddress,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });
    const accessToken = await this.tokens.signAccessToken({
      id: userId,
      sessionId: session.id,
    });
    return { accessToken, refreshToken };
  }

  /**
   * Swaps a refresh token for a new pair. The old refresh token stops working
   * immediately (rotation); the update is conditional on the old hash, so two
   * requests racing with the same token can't both succeed.
   */
  async refresh(refreshToken: string): Promise<IssuedTokens> {
    const oldHash = this.tokens.hash(refreshToken);
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: oldHash },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session expired, please sign in again');
    }

    const next = this.tokens.newRefreshToken();
    const { count } = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: oldHash, revokedAt: null },
      data: {
        refreshTokenHash: this.tokens.hash(next),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });
    if (count !== 1)
      throw new UnauthorizedException('Session expired, please sign in again');

    const accessToken = await this.tokens.signAccessToken({
      id: session.userId,
      sessionId: session.id,
    });
    return { accessToken, refreshToken: next };
  }

  /** Ends the session that owns this refresh token. Unknown tokens are ignored. */
  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: {
        refreshTokenHash: this.tokens.hash(refreshToken),
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** The signed-in user and the publications they belong to. */
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        emailVerifiedAt: true,
        passwordHash: true,
        createdAt: true,
        accounts: { select: { provider: true } },
        memberships: {
          where: { status: 'ACTIVE', publication: { deletedAt: null } },
          select: {
            role: true,
            publication: {
              select: {
                id: true,
                name: true,
                slug: true,
                logoAssetId: true,
                logo: { select: { storageKey: true } },
                onboardingCompletedAt: true,
              },
            },
          },
        },
      },
    });
    if (!user) throw new UnauthorizedException();
    const { accounts, memberships, passwordHash, emailVerifiedAt, ...rest } =
      user;
    return {
      ...rest,
      emailVerified: emailVerifiedAt !== null,
      hasPassword: passwordHash !== null,
      providers: accounts.map((a) => a.provider.toLowerCase()),
      publications: memberships.map(({ publication, role }) => {
        const { logo, ...rest } = publication;
        return {
          ...rest,
          logoUrl: logo ? this.assets.urlFor(logo.storageKey) : null,
          role,
        };
      }),
    };
  }
}
