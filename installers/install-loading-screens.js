/**
 * install-loading-screens.js  —  Tactix FM
 *
 * WHY THIS EXISTS
 *
 * Dare, chat 41: "loading state to be added to all pages, instead of rendering
 * all pages on each toggle." Tapping Club, Squad, Fixtures, Table or Market
 * left the OLD page on screen, apparently dead, until the new one had fetched
 * everything. On a phone on mobile data that is long enough to wonder whether
 * the tap registered, and to tap again.
 *
 * Next.js renders a route's loading.tsx the instant the tab is tapped. So every
 * page gets one, all showing the same thing: the wordmark and a few bars where
 * the content will be.
 *
 * Deliberately plain -- no spinner, no percentage. It is on screen for well
 * under a second, and anything moving fast there is just noise. A phone set to
 * reduce motion gets no movement at all.
 *
 * WHAT IS ADDED
 *
 * - components/PageLoading.tsx  the screen itself, one copy
 * - a loading.tsx for: dashboard, squad, squad/select, fixtures, table, market,
 *   match/[id], account
 *
 * Nothing existing is touched: these are new files only, so there is nothing to
 * overwrite and nothing to undo.
 *
 * SAFE TO RUN TWICE.
 */

const fs = require('fs');
const path = require('path');

const FILES = [
  {
    target: 'components/PageLoading.tsx',
    b64:
    'LyoqCiAqIFRhY3RpeCBGTSDigJQgd2hhdCBhIHBhZ2Ugc2hvd3Mgd2hpbGUgaXQgaXMgYXJyaXZpbmcgIChjb21wb25lbnRzL1Bh' +
    'Z2VMb2FkaW5nLnRzeCkKICoKICogRGFyZSwgY2hhdCA0MTogImxvYWRpbmcgc3RhdGUgdG8gYmUgYWRkZWQgdG8gYWxsIHBhZ2Vz' +
    'LCBpbnN0ZWFkIG9mIHJlbmRlcmluZwogKiBhbGwgcGFnZXMgb24gZWFjaCB0b2dnbGUuIiBUYXBwaW5nIENsdWIsIFNxdWFkLCBG' +
    'aXh0dXJlcywgVGFibGUgb3IgTWFya2V0CiAqIGxlZnQgdGhlIHNjcmVlbiBvbiB0aGUgb2xkIHBhZ2UsIGFwcGFyZW50bHkgZGVh' +
    'ZCwgdW50aWwgdGhlIG5ldyBvbmUgaGFkCiAqIGZldGNoZWQgZXZlcnl0aGluZyAtLSBvbiBhIHBob25lIG9uIE5pZ2VyaWFuIG1v' +
    'YmlsZSBkYXRhIHRoYXQgaXMgYSBsb25nIHRpbWUKICogdG8gd29uZGVyIHdoZXRoZXIgdGhlIHRhcCByZWdpc3RlcmVkLgogKgog' +
    'KiBOZXh0LmpzIHNob3dzIGEgcm91dGUncyBsb2FkaW5nLnRzeCB0aGUgaW5zdGFudCBhIHRhYiBpcyB0YXBwZWQsIHNvIHRoZQog' +
    'KiBhbnN3ZXIgaXMgdGhlIHNhbWUgc2hhcGUgZm9yIGV2ZXJ5IHBhZ2U6IHRoZSB3b3JkbWFyaywgdGhlbiBhIGZldyBiYXJzIHdo' +
    'ZXJlCiAqIHRoZSBjb250ZW50IHdpbGwgYmUuIEl0IHNheXMgInlvdXIgdGFwIHdvcmtlZCwgaXQgaXMgY29taW5nIiBhbmQgbm90' +
    'aGluZwogKiBtb3JlLCB3aGljaCBpcyBhbGwgaXQgbmVlZHMgdG8gc2F5LgogKgogKiBEZWxpYmVyYXRlbHkgcGxhaW46IG5vIHNw' +
    'aW5uZXIsIG5vIHBlcmNlbnRhZ2UsIG5vIGNsZXZlcm5lc3MuIEl0IGlzIG9uCiAqIHNjcmVlbiBmb3Igd2VsbCB1bmRlciBhIHNl' +
    'Y29uZCBhbmQgYW55dGhpbmcgbW92aW5nIGZhc3QgaXMganVzdCBub2lzZS4KICovCgpjb25zdCBCQVJTID0gWwogIHsgdzogJzYy' +
    'JScsIGg6ICcyLjRyZW0nLCBnYXA6ICcxLjI1cmVtJyB9LAogIHsgdzogJzg4JScsIGg6ICcxcmVtJywgZ2FwOiAnMC42cmVtJyB9' +
    'LAogIHsgdzogJzc0JScsIGg6ICcxcmVtJywgZ2FwOiAnMnJlbScgfSwKICB7IHc6ICcxMDAlJywgaDogJzQuNXJlbScsIGdhcDog' +
    'JzAuODVyZW0nIH0sCiAgeyB3OiAnMTAwJScsIGg6ICc0LjVyZW0nLCBnYXA6ICcwLjg1cmVtJyB9LAogIHsgdzogJzEwMCUnLCBo' +
    'OiAnNC41cmVtJywgZ2FwOiAnMCcgfSwKXQoKZXhwb3J0IGRlZmF1bHQgZnVuY3Rpb24gUGFnZUxvYWRpbmcoKSB7CiAgcmV0dXJu' +
    'ICgKICAgIDxtYWluIGNsYXNzTmFtZT0iY2UtbG9hZCI+CiAgICAgIDxzdHlsZT57Y3NzfTwvc3R5bGU+CiAgICAgIDxkaXYgY2xh' +
    'c3NOYW1lPSJjZS1sb2FkZnJhbWUiPgogICAgICAgIDxwIGNsYXNzTmFtZT0iY2UtbG9hZG1hcmsiPlRhY3RpeCBGTTwvcD4KICAg' +
    'ICAgICB7QkFSUy5tYXAoKGIsIGkpID0+ICgKICAgICAgICAgIDxzcGFuCiAgICAgICAgICAgIGtleT17aX0KICAgICAgICAgICAg' +
    'Y2xhc3NOYW1lPSJjZS1iYXIiCiAgICAgICAgICAgIHN0eWxlPXt7IHdpZHRoOiBiLncsIGhlaWdodDogYi5oLCBtYXJnaW5Cb3R0' +
    'b206IGIuZ2FwIH19CiAgICAgICAgICAvPgogICAgICAgICkpfQogICAgICA8L2Rpdj4KICAgIDwvbWFpbj4KICApCn0KCmNvbnN0' +
    'IGNzcyA9IGAKLmNlLWxvYWQgewogIC0tcGl0Y2g6ICAjMEIxNzEyOwogIC0tcmFpc2VkOiAjMTMyMDE5OwogIC0tbXV0ZWQ6ICAj' +
    'ODY5QThEOwoKICBtaW4taGVpZ2h0OiAxMDBkdmg7CiAgYmFja2dyb3VuZDogdmFyKC0tcGl0Y2gpOwogIGNvbG9yOiB2YXIoLS1t' +
    'dXRlZCk7CiAgZm9udC1mYW1pbHk6ICdCYXJsb3cnLCBzeXN0ZW0tdWksIHNhbnMtc2VyaWY7CiAgZGlzcGxheTogZmxleDsKICBq' +
    'dXN0aWZ5LWNvbnRlbnQ6IGNlbnRlcjsKICBwYWRkaW5nOiAycmVtIDEuMjVyZW0gM3JlbTsKfQoKLmNlLWxvYWRmcmFtZSB7IHdp' +
    'ZHRoOiAxMDAlOyBtYXgtd2lkdGg6IDMwcmVtOyB9CgouY2UtbG9hZG1hcmsgewogIGZvbnQtZmFtaWx5OiAnQmFybG93IFNlbWkg' +
    'Q29uZGVuc2VkJywgc3lzdGVtLXVpLCBzYW5zLXNlcmlmOwogIGZvbnQtd2VpZ2h0OiA3MDA7CiAgZm9udC1zaXplOiAwLjk1cmVt' +
    'OwogIGNvbG9yOiB2YXIoLS1tdXRlZCk7CiAgbWFyZ2luOiAwIDAgMnJlbTsKfQoKLmNlLWJhciB7CiAgZGlzcGxheTogYmxvY2s7' +
    'CiAgYmFja2dyb3VuZDogdmFyKC0tcmFpc2VkKTsKICBib3JkZXItcmFkaXVzOiAzcHg7CiAgYW5pbWF0aW9uOiBjZS1icmVhdGhl' +
    'IDEuNHMgZWFzZS1pbi1vdXQgaW5maW5pdGU7Cn0KCkBrZXlmcmFtZXMgY2UtYnJlYXRoZSB7CiAgMCUsIDEwMCUgeyBvcGFjaXR5' +
    'OiAxOyB9CiAgNTAlICAgICAgeyBvcGFjaXR5OiAwLjQ1OyB9Cn0KCi8qIGEgcGhvbmUgdGhhdCBhc2tzIGZvciBsZXNzIG1vdmVt' +
    'ZW50IGdldHMgbm9uZSAqLwpAbWVkaWEgKHByZWZlcnMtcmVkdWNlZC1tb3Rpb246IHJlZHVjZSkgewogIC5jZS1iYXIgeyBhbmlt' +
    'YXRpb246IG5vbmU7IH0KfQpgCg==',
  },
  {
    target: 'app/dashboard/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/squad/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/squad/select/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9y' +
    'dCBkZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/fixtures/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/table/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/market/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/match/[id]/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9y' +
    'dCBkZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
  {
    target: 'app/account/loading.tsx',
    b64:
    'LyoqCiAqIFNob3duIHRoZSBpbnN0YW50IHRoaXMgdGFiIGlzIHRhcHBlZCwgdW50aWwgdGhlIHBhZ2UgaGFzIHdoYXQgaXQgbmVl' +
    'ZHMKICogKGNoYXQgNDEsIGZyb20gRGFyZSkuIFNhbWUgc2NyZWVuIGV2ZXJ5d2hlcmUgLS0gc2VlIGNvbXBvbmVudHMvUGFnZUxv' +
    'YWRpbmcuCiAqLwppbXBvcnQgUGFnZUxvYWRpbmcgZnJvbSAnLi4vLi4vY29tcG9uZW50cy9QYWdlTG9hZGluZycKCmV4cG9ydCBk' +
    'ZWZhdWx0IGZ1bmN0aW9uIExvYWRpbmcoKSB7CiAgcmV0dXJuIDxQYWdlTG9hZGluZyAvPgp9Cg==',
  },
];

if (!fs.existsSync('app')) {
  console.log('No app folder here. Run this from the club-empire folder.');
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

let written = 0;
let left = 0;

for (const f of FILES) {
  const p = path.join(...f.target.split('/'));
  const body = Buffer.from(f.b64, 'base64').toString('utf8');

  if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') === body) {
    left++;
    continue;
  }

  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  console.log('Wrote ' + f.target);
  written++;
}

if (written === 0) {
  console.log('This change is already in place.');
  console.log('Nothing was changed.');
} else {
  console.log('Done. ' + written + ' written, ' + left + ' already there.');
}
