import type { Page } from '@playwright/test'

export async function stubCloud(page: Page, respond: (prompt: string) => unknown, unavailable?: (url: string) => boolean) {
  await page.addInitScript(() => {
    Object.assign(window, {
      grecaptcha: {
        enterprise: {
          ready: (callback: () => void) => callback(),
          render: () => 0,
          execute: async () => 'test-recaptcha-token',
        },
      },
    })
  })
  await page.route(url => url.pathname.endsWith(':exchangeRecaptchaEnterpriseToken'), route => route.fulfill({
    json: { token: 'test-app-check-token', ttl: '3600s' },
  }))
  await page.route(url => url.pathname.endsWith(':generateContent'), route => {
    if (unavailable?.(route.request().url())) {
      return route.fulfill({ status: 503, json: { error: { message: 'Model overloaded' } } })
    }
    const answer = respond(route.request().postDataJSON()?.contents?.[0]?.parts?.[0]?.text ?? '')
    return route.fulfill({ json: { candidates: [{ content: { role: 'model', parts: [{
      text: typeof answer === 'string' ? answer : JSON.stringify(answer),
    }] }, finishReason: 'STOP' }] } })
  })
}
