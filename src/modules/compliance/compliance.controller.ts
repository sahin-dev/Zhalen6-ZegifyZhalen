import { Body, Controller, Get, Header, Param, Post } from '@nestjs/common';
import { Public, Roles } from '../../common/decorators';
import { SitePolicyService } from '../site-policy/site-policy.service';
import { ComplianceService } from './compliance.service';
import { AccountDeletionRequestDto } from './dto/account-deletion-request.dto';

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Zegify</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#202124}input,button{font:inherit;padding:12px;width:100%;box-sizing:border-box;margin:6px 0}button{background:#2457d6;color:#fff;border:0;border-radius:6px;cursor:pointer}.muted{color:#5f6368}</style></head>
<body><main>${body}</main></body></html>`;

@Controller()
export class ComplianceController {
  constructor(
    private readonly compliance: ComplianceService,
    private readonly policies: SitePolicyService,
  ) {}

  @Public()
  @Get('account-deletion')
  @Header('Content-Type', 'text/html; charset=utf-8')
  deletionPage() {
    return page(
      'Delete your account',
      `<h1>Delete your Zegify account</h1><p>You can permanently delete your account in the Zegify app under Profile. If you cannot access the app, submit your account email below.</p>
      <form method="post" action="/api/v1/account-deletion/request"><label for="email">Account email</label><input id="email" name="email" type="email" autocomplete="email" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">Request account deletion</button></form>
      <p class="muted">Identity may be verified before deletion. Transaction records may be retained only where required for tax, fraud prevention, or other legal obligations; profile data and user-generated content are deleted or anonymized.</p>`,
    );
  }

  @Public()
  @Post('account-deletion/request')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async requestDeletion(@Body() dto: AccountDeletionRequestDto) {
    await this.compliance.requestDeletion(dto.email, dto.password);
    return page(
      'Deletion requested',
      '<h1>Request received</h1><p>If an account matches that email, the deletion request has been recorded. Identity may be verified before it is processed.</p>',
    );
  }

  @Get('account-deletion/requests')
  @Roles('ADMIN', 'SUPER_ADMIN')
  deletionRequests() {
    return this.compliance.deletionRequests();
  }

  @Post('account-deletion/requests/:id/complete')
  @Roles('ADMIN', 'SUPER_ADMIN')
  completeDeletionRequest(@Param('id') id: string) {
    return this.compliance.completeDeletionRequest(id);
  }

  @Public()
  @Get(['legal/privacy', 'privacy'])
  @Header('Content-Type', 'text/html; charset=utf-8')
  async privacy() {
    const policy = await this.policies.getPolicyByType('Privacy');
    return page('Privacy Policy', policy.content);
  }

  @Public()
  @Get(['legal/terms', 'terms'])
  @Header('Content-Type', 'text/html; charset=utf-8')
  async terms() {
    const policy = await this.policies.getPolicyByType('Terms');
    return page('Terms and Conditions', policy.content);
  }
}
