import { afterEach, describe, expect, it } from 'vitest';
import { brandCampaignEmail, brandedTextFooter, extractBodyContent, renderBrandedEmail } from './emailLayout.js';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('renderBrandedEmail', () => {
  it('has the logo header and the site contact footer', () => {
    process.env.EMAIL_LOGO_URL = 'https://app.example.com/email/logo.png';
    process.env.EMAIL_CONTACT_EMAIL = 'contact@example.com';
    process.env.EMAIL_COMPANY_PHONE = '+1 (202) 555-0143';
    const html = renderBrandedEmail({ title: 'T', bodyHtml: '<p>Body</p>' });
    expect(html).toContain('src="https://app.example.com/email/logo.png"');
    expect(html).toContain('mailto:contact@example.com');
    expect(html).toContain('example.com');
    expect(html).toContain('CloudiSpace');
    expect(html).toContain('<p>Body</p>');
    expect(html).toContain('tel:+12025550143');
  });

  it('leaves out every detail that is not configured', () => {
    for (const key of ['EMAIL_LOGO_URL', 'APPLY_EMAIL_LOGO_URL', 'EMAIL_CONTACT_EMAIL', 'EMAIL_COMPANY_PHONE', 'EMAIL_COMPANY_ADDRESS']) delete process.env[key];
    const html = renderBrandedEmail({ title: 'T', bodyHtml: '' });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('mailto:');
    expect(html).not.toContain('tel:');
  });

  it('shows phone and address once configured, escaped', () => {
    process.env.EMAIL_COMPANY_PHONE = '(555) 010-2000';
    process.env.EMAIL_COMPANY_ADDRESS = '1 Main St\nSuite <2>';
    const html = renderBrandedEmail({ title: 'T', bodyHtml: '' });
    expect(html).toContain('href="tel:5550102000"');
    expect(html).toContain('1 Main St<br>Suite &lt;2&gt;');
    expect(brandedTextFooter()).toContain('(555) 010-2000');
  });
});

describe('brandCampaignEmail', () => {
  it('wraps only the body of a full document and adds a text part', () => {
    process.env.EMAIL_CONTACT_EMAIL = 'contact@example.com';
    const out = brandCampaignEmail({ subject: 'Hi', html: '<html><head><title>x</title></head><body><p>Hello <a href="https://a.b">there</a></p></body></html>' });
    expect(out.html.match(/<html/g)?.length).toBe(1);
    expect(out.html).toContain('<p>Hello <a href="https://a.b">there</a></p>');
    expect(out.text).toContain('Hello there (https://a.b)');
    expect(out.text).toContain('contact@example.com');
  });

  it('keeps fragments as is', () => {
    expect(extractBodyContent('<p>x</p>')).toBe('<p>x</p>');
  });
});
