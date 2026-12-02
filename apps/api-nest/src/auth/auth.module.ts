import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController, UserController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { OAuthController } from './oauth/oauth.controller.js';
import { OAuthLoginService } from './oauth/oauth-login.service.js';
import { OAuthProviders } from './oauth/oauth-providers.js';
import { PasswordResetService } from './password-reset.service.js';
import { TokenService } from './token.service.js';
import { UserService } from './user.service.js';

@Module({
  controllers: [AuthController, UserController, OAuthController],
  providers: [
    AuthService,
    PasswordResetService,
    TokenService,
    UserService,
    OAuthLoginService,
    OAuthProviders,
    // Mọi route của app cần JWT, trừ route có @Public()
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AuthModule {}
