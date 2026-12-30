import { securityPath } from '../utils/route/security-path'
import {
  assertAdminOrigin,
  assertCsrfToken,
  requireAdminSession,
} from '../utils/route/auth-session'
import { assertRequestRateLimit } from '../utils/route/request-rate-limit'
import { isAdminMediaReadPath } from '../../shared/constants/admin-media-preview'

function isAtOrBelow(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export default defineEventHandler(async (event) => {
  // H3 accepts trailing slashes; security checks must cover the same routes.
  const pathname = securityPath(event)
  if (pathname === null) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid request path' })
  }

  if (
    event.method === 'POST'
    && pathname === '/api/auth/login'
  ) {
    assertAdminOrigin(event)
    // 按可信客户端 IP 摘要限流；用户名维度在登录处理器内解析 body 后追加。
    assertRequestRateLimit(event, 'login')
    return
  }

  if (
    event.method === 'POST'
    && pathname === '/api/public/v1/analytics/events'
  ) {
    // 先按可信客户端地址摘要限制请求量，阻止通过轮换会话 ID 绕过。
    // 摘要只存在于单进程 60 秒内存桶，不写数据库或日志。
    assertRequestRateLimit(event, 'analytics')
    return
  }

  if (
    pathname === '/api/auth/logout'
    || isAtOrBelow(pathname, '/api/admin')
  ) {
    // T34-F5：只对**认证失败**的管理探测按可信 IP 摘要限流。
    // 已认证流量不进这个桶，因此正常管理操作不会被匿名扫描挤掉；
    // 反过来匿名扫描也无法消耗管理员自己的写窗口。
    let session: Awaited<ReturnType<typeof requireAdminSession>>
    try {
      session = await requireAdminSession(event, Date.now(), {
        touch: !(['GET', 'HEAD'].includes(event.method) && isAdminMediaReadPath(pathname)),
      })
    }
    catch (error) {
      assertRequestRateLimit(event, 'adminProbe')
      throw error
    }

    if (!['GET', 'HEAD'].includes(event.method)) {
      assertAdminOrigin(event)
      assertCsrfToken(event, session.csrfToken)
      if (isAtOrBelow(pathname, '/api/admin')) {
        // 已认证管理写按管理员 ID 分桶。
        assertRequestRateLimit(event, 'adminWrite', {
          adminId: session.user.id,
        })
      }
    }
    event.context.adminSession = session
  }
})
