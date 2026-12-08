/** @jest-environment node */
import { applyEmailRig, rigForEmail } from '~/server/utils/emailRigs'
import { unwrapMailchimp, unwrapSubstack, unwrapQueryRedirect } from '~/server/utils/emailRigs/unwrap'
import { cleanEmailHtml } from '~/server/utils/emailClean'
import { inferNewsletterAuthor, parseListIdName } from '~/server/utils/emailIngest'

describe('newsletter capture & email rigs', () => {
  it('unwraps Mailchimp base64 click-tracking links', () => {
    const inner = JSON.stringify({ url: 'https://www.ben-evans.com/benedictevans/2026/12/ai-scale' })
    const outer = Buffer.from(JSON.stringify({ p: inner })).toString('base64')
    const tracked = `https://click.mailchimp.com/track/click/12345/ben-evans.us6.list-manage.com?p=${encodeURIComponent(outer)}`
    expect(unwrapMailchimp(tracked)).toBe('https://www.ben-evans.com/benedictevans/2026/12/ai-scale')
  })

  it('unwraps Substack open links and strips referral tracking params', () => {
    expect(
      unwrapSubstack('https://open.substack.com/pub/oneusefulthing/p/the-shape-of-ai?r=abc123&isFreemail=true'),
    ).toBe('https://oneusefulthing.substack.com/p/the-shape-of-ai')
    expect(
      unwrapSubstack('https://kentbeck.substack.com/p/human-needs?utm_source=email&r=xyz&post_id=99'),
    ).toBe('https://kentbeck.substack.com/p/human-needs')
  })

  it('matches subdomain rigs (us6.list-manage.com, *.substack.com, mail.beehiiv.com)', () => {
    const mcHtml = `
      <a href="https://us6.list-manage.com/unsubscribe?id=1">Unsubscribe</a>
      <a href="https://mailchi.mp/benevans/issue-672">View this email in your browser</a>
      <p>Benedict analysis of AI infrastructure.</p>
    `
    expect(rigForEmail(mcHtml)?.id).toBe('mailchimp')
    const mc = applyEmailRig(mcHtml)
    expect(mc.url).toBe('https://mailchi.mp/benevans/issue-672')

    const subHtml = `
      <a href="https://open.substack.com/pub/oneusefulthing/p/agents-at-work?r=123">Read in browser</a>
      <a href="https://oneusefulthing.substack.com/action/disable_email">Unsubscribe</a>
    `
    expect(rigForEmail(subHtml)?.id).toBe('substack')
    const sub = applyEmailRig(subHtml)
    expect(sub.url).toBe('https://oneusefulthing.substack.com/p/agents-at-work')

    const bhUrl = unwrapQueryRedirect(
      'https://link.mail.beehiiv.com/ss/c/abc?url=https%3A%2F%2Fexample.beehiiv.com%2Fp%2Fweekly-ai',
    )
    expect(bhUrl).toBe('https://example.beehiiv.com/p/weekly-ai')
  })

  it('extracts an editorial lead image, skips tiny icons/pixels, and strips newsletter unsubscribe footers', () => {
    const raw = `
      <div style="display:none">This week: why org structure bottlenecks AI coding speed.</div>
      <img src="https://cdn.example.com/pixel.gif" width="1" height="1" />
      <img src="https://cdn.example.com/facebook-icon.png" width="24" height="24" />
      <img src="https://cdn.example.com/hero-chart.jpg" width="640" height="360" />
      <p>Real substantive newsletter paragraph with real insights for the reader.</p>
      <div>You are receiving this email because you subscribed. Unsubscribe from this list or update your preferences.</div>
      <p>Powered by Mailchimp</p>
    `
    const cleaned = cleanEmailHtml(raw)
    expect(cleaned.preheader).toContain('why org structure bottlenecks AI coding speed')
    expect(cleaned.imageUrl).toBe('https://cdn.example.com/hero-chart.jpg')
    expect(cleaned.html).toContain('Real substantive newsletter paragraph')
    expect(cleaned.html).not.toContain('Unsubscribe from this list')
    expect(cleaned.html).not.toContain('Powered by Mailchimp')
  })

  it('infers clean newsletter authors from List-Id, direct From display name, or issue subject prefix', () => {
    expect(parseListIdName(`"Benedict's Newsletter" <abc.list-id.mcsv.net>`)).toBe("Benedict's Newsletter")
    expect(
      inferNewsletterAuthor({
        listId: `"Benedict's Newsletter" <abc.list-id.mcsv.net>`,
        senderEmail: 'bounce@mcsv.net',
        subject: "Benedict's Newsletter: No. 672",
      }),
    ).toBe("Benedict's Newsletter")

    expect(
      inferNewsletterAuthor({
        fromName: 'Ethan Mollick',
        fromAddress: 'oneusefulthing@substack.com',
        accountEmail: 'reader@example.com',
        subject: 'New issue',
      }),
    ).toBe('Ethan Mollick')

    // Forwarded by the user themselves: do not credit the user as author; fall back to subject prefix
    expect(
      inferNewsletterAuthor({
        fromName: 'Petter',
        fromAddress: 'reader@example.com',
        accountEmail: 'reader@example.com',
        subject: 'Fwd: SWLW #732: Take asymmetric bets',
      }),
    ).toBe('SWLW')
  })
})
