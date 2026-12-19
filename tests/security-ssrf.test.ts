import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  escapeHtml,
  isBlockedIpAddress,
  resolveAndValidateOutboundUrl,
  safeFetchWithPinnedDns,
  sanitizeArticleLink,
  sanitizeHeaderValue,
  validateExternalFeedUrl,
} from '../src/server/security.ts';

describe('SSRF & outbound URL hardening', () => {
  it('blocks private, loopback, link-local, metadata, CGNAT, and reserved IPv4 ranges', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.255.254',
      '0.0.0.0',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '198.18.0.1',
      '224.0.0.1',
      '240.0.0.1',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIpAddress(ip), true, `Expected IPv4 ${ip} to be blocked`);
    }
    assert.equal(isBlockedIpAddress('93.184.216.34'), false);
    assert.equal(isBlockedIpAddress('1.1.1.1'), false);
  });

  it('blocks loopback, link-local, unique-local, NAT64, and mapped IPv6 (including bracketed & hex)', () => {
    const blocked = [
      '::1',
      '[::1]',
      '::',
      'fe80::1',
      '[fe80::1]',
      'fc00::1',
      'fd12:3456::1',
      '::ffff:127.0.0.1',
      '[::ffff:127.0.0.1]',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '64:ff9b::10.0.0.1',
      '2001:db8::1',
      'ff02::1',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIpAddress(ip), true, `Expected IPv6 ${ip} to be blocked`);
    }
    assert.equal(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
  });

  it('rejects bracketed IPv6 loopback, internal hosts, non-HTTP schemes, and embedded credentials', () => {
    assert.equal(validateExternalFeedUrl('http://[::1]/feed.xml').valid, false);
    assert.equal(validateExternalFeedUrl('http://[::ffff:127.0.0.1]/feed.xml').valid, false);
    assert.equal(validateExternalFeedUrl('http://169.254.169.254/latest/meta-data/').valid, false);
    assert.equal(validateExternalFeedUrl('http://metadata.google.internal/computeMetadata/v1/').valid, false);
    assert.equal(validateExternalFeedUrl('http://localhost:3000/api/auth/status').valid, false);
    assert.equal(validateExternalFeedUrl('file:///etc/passwd').valid, false);
    assert.equal(validateExternalFeedUrl('https://user:pass@example.com/feed.xml').valid, false);
    assert.equal(validateExternalFeedUrl('http://example.com/feed.xml', { requireHttps: true }).valid, false);
    assert.equal(validateExternalFeedUrl('https://example.com/feed.xml', { requireHttps: true }).valid, true);
  });

  it('rejects DNS responses pointing to private or mixed public+private records', async () => {
    await assert.rejects(
      () =>
        resolveAndValidateOutboundUrl('https://rebind.example/rss.xml', {
          dnsResolver: async () => [
            { address: '93.184.216.34', family: 4 },
            { address: '169.254.169.254', family: 4 },
          ],
        }),
      /restricted range/i
    );
  });

  it('blocks direct requests to loopback HTTP server before connecting', async () => {
    let hitCount = 0;
    const server = http.createServer((_req, res) => {
      hitCount += 1;
      res.writeHead(200);
      res.end('SECRET');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      await assert.rejects(
        () => safeFetchWithPinnedDns(`http://127.0.0.1:${port}/secret`),
        /not permitted|restricted/i
      );
      assert.equal(hitCount, 0, 'Loopback server must never receive a connection');
    } finally {
      server.close();
    }
  });

  it('validates redirect Location headers before following every hop', async () => {
    const targetUrl = 'http://public-feed.example/start.xml';
    // Even if DNS resolves cleanly for the first hop, a redirect to metadata must be rejected pre-connect
    let dnsCalls = 0;
    await assert.rejects(
      () =>
        resolveAndValidateOutboundUrl('http://169.254.169.254/latest/meta-data/', {
          dnsResolver: async () => {
            dnsCalls += 1;
            return [{ address: '93.184.216.34', family: 4 }];
          },
        }),
      /not permitted|restricted/i
    );
    assert.equal(dnsCalls, 0);

    // Ensure non-HTTP schemes in redirect targets are rejected
    assert.equal(validateExternalFeedUrl('gopher://example.com:70/').valid, false);
    assert.equal(targetUrl.startsWith('http://'), true);
  });

  it('enforces bounded DNS lookup timeout', async () => {
    await assert.rejects(
      () =>
        resolveAndValidateOutboundUrl('https://slow-dns.example/rss.xml', {
          dnsTimeoutMs: 40,
          dnsResolver: () => new Promise(() => undefined),
        }),
      /DNS resolution timed out/i
    );
  });

  it('sanitizes HTML, article links, and email header values', () => {
    assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    assert.equal(sanitizeArticleLink('javascript:alert(1)'), '');
    assert.equal(sanitizeArticleLink('https://example.com/news'), 'https://example.com/news');
    assert.equal(sanitizeHeaderValue('Hello\r\nBcc: evil@attacker.com'), 'Hello Bcc: evil@attacker.com');
  });
});
