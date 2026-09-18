/**
 * install-confirm-error.js  —  Tactix FM
 *
 * WHY THIS EXISTS
 *
 * /confirm told people their code had EXPIRED whenever verification failed,
 * whatever the real reason. Supabase answers a mistyped code and a genuinely
 * stale one with the same string -- "Token has expired or is invalid" -- and
 * the page tested that string for the word "expired", so every failure came
 * back as "That code has expired. Ask for a new one below."
 *
 * That wording cost real time in chat 40. The codes were failing because
 * Supabase was issuing EIGHT digits into a box that accepted six; the page
 * said "expired", so we went looking at expiry windows instead of at the
 * length. The length is fixed (OTP set to 6). The wording was left behind and
 * is fixed here.
 *
 * WHAT CHANGES  (app/confirm/page.tsx only)
 *
 * 1. One honest message on a failed code: it may be mistyped, it may be old,
 *    and either way the answer is to look again or send another.
 * 2. "Send another" no longer prints Supabase's raw text at the user, which
 *    reads like "For security purposes, you can only request this after 47
 *    seconds". It says to wait a minute.
 *
 * SAFE TO RUN TWICE. It checks the file before touching it and stops if it
 * does not find what it expects.
 */

const fs = require('fs');
const path = require('path');

const TARGET = path.join('app', 'confirm', 'page.tsx');

const OLD_MARKER = "verifyErr.message.toLowerCase().includes('expired')";
const NEW_MARKER = 'It may be mistyped, or it may have expired';

const CONTENT_B64 =
  'J3VzZSBjbGllbnQnCgovKioKICogVGFjdGl4IEZNIOKAlCBDb25maXJtIHlvdXIgZW1haWwgd2l0aCBhIGNvZGUgICgvY29uZmly' +
  'bSkKICoKICogQSBMSU5LIElOIEFOIEVNQUlMIElTIE5PVCBSRUxJQUJMRSBPTiBBIFBIT05FIChjaGF0IDQwLCBPbGEncyBkZWNp' +
  'c2lvbiBhZnRlcgogKiBoaXR0aW5nIGl0IHJlcGVhdGVkbHkpLiBZYWhvbydzIGFwcCAtLSBhbmQgcGxlbnR5IG9mIG90aGVycyAt' +
  'LSBvcGVuIGxpbmtzIGluCiAqIHRoZWlyIG93biBidWlsdC1pbiBicm93c2VyLCB3aGljaCBkb2VzIG5vdCBzaGFyZSBhIHNlc3Np' +
  'b24gd2l0aCB0aGUgYnJvd3NlcgogKiB0aGUgcGVyc29uIGFjdHVhbGx5IHVzZXMuIFRoZSBjb25maXJtYXRpb24gaGFwcGVucyBp' +
  'biBhIHdpbmRvdyB0aGF0IGlzIHRoZW4KICogdGhyb3duIGF3YXksIHNvIGl0IGxvb2tzIGFzIHRob3VnaCBub3RoaW5nIHdvcmtl' +
  'ZC4gT2xhIGhhZCB0byBjb3B5IHRoZSBsaW5rCiAqIG91dCBhbmQgcGFzdGUgaXQgaW50byBDaHJvbWUgZXZlcnkgc2luZ2xlIHRp' +
  'bWUuCiAqCiAqIEEgc2l4LWRpZ2l0IGNvZGUgc2lkZXN0ZXBzIGFsbCBvZiBpdC4gTm90aGluZyB0byB0YXAsIG5vdGhpbmcgZm9y' +
  'IGEgbWFpbCBhcHAKICogdG8gbWFuZ2xlLCBhbmQgaXQgd29ya3MgdGhlIHNhbWUgb24gZXZlcnkgcGhvbmUgYW5kIGV2ZXJ5IHBy' +
  'b3ZpZGVyLgogKgogKiBUaGUgYWRkcmVzcyBpcyBjYXJyaWVkIGhlcmUgZnJvbSB0aGUgc2lnbnVwIHBhZ2UsIGJ1dCBpdCBjYW4g' +
  'YmUgdHlwZWQgaW4KICogdG9vLCBzbyBzb21lb25lIHdobyBjb21lcyBiYWNrIHRvbW9ycm93IG9uIGEgZGlmZmVyZW50IGRldmlj' +
  'ZSBjYW4gc3RpbGwKICogZmluaXNoLgogKgogKiBOb3RlIG9uIHRoZSBlcnJvciB3b3JkaW5nIGJlbG93OiBTdXBhYmFzZSBjYW5u' +
  'b3QgdGVsbCB1cyB3aGV0aGVyIGEgY29kZSB3YXMKICogd3Jvbmcgb3IgbWVyZWx5IG9sZCwgc28gdGhpcyBwYWdlIG5vIGxvbmdl' +
  'ciBwcmV0ZW5kcyB0byBrbm93LgogKi8KCmltcG9ydCB7IFN1c3BlbnNlLCB1c2VTdGF0ZSB9IGZyb20gJ3JlYWN0JwppbXBvcnQg' +
  'eyB1c2VSb3V0ZXIsIHVzZVNlYXJjaFBhcmFtcyB9IGZyb20gJ25leHQvbmF2aWdhdGlvbicKaW1wb3J0IExpbmsgZnJvbSAnbmV4' +
  'dC9saW5rJwppbXBvcnQgeyBzdXBhYmFzZSB9IGZyb20gJy4uLy4uL2xpYi9zdXBhYmFzZScKCmZ1bmN0aW9uIENvbmZpcm1Gb3Jt' +
  'KCkgewogIGNvbnN0IHJvdXRlciA9IHVzZVJvdXRlcigpCiAgY29uc3QgcGFyYW1zID0gdXNlU2VhcmNoUGFyYW1zKCkKCiAgY29u' +
  'c3QgW2VtYWlsLCBzZXRFbWFpbF0gPSB1c2VTdGF0ZShwYXJhbXMuZ2V0KCdlbWFpbCcpID8/ICcnKQogIGNvbnN0IFtjb2RlLCBz' +
  'ZXRDb2RlXSA9IHVzZVN0YXRlKCcnKQogIGNvbnN0IFtidXN5LCBzZXRCdXN5XSA9IHVzZVN0YXRlKGZhbHNlKQogIGNvbnN0IFtl' +
  'cnJvciwgc2V0RXJyb3JdID0gdXNlU3RhdGU8c3RyaW5nIHwgbnVsbD4obnVsbCkKICBjb25zdCBbcmVzZW50LCBzZXRSZXNlbnRd' +
  'ID0gdXNlU3RhdGUoZmFsc2UpCgogIGFzeW5jIGZ1bmN0aW9uIGNvbmZpcm0oKSB7CiAgICBzZXRCdXN5KHRydWUpCiAgICBzZXRF' +
  'cnJvcihudWxsKQogICAgdHJ5IHsKICAgICAgY29uc3QgeyBlcnJvcjogdmVyaWZ5RXJyIH0gPSBhd2FpdCBzdXBhYmFzZS5hdXRo' +
  'LnZlcmlmeU90cCh7CiAgICAgICAgZW1haWw6IGVtYWlsLnRyaW0oKS50b0xvd2VyQ2FzZSgpLAogICAgICAgIHRva2VuOiBjb2Rl' +
  'LnRyaW0oKSwKICAgICAgICB0eXBlOiAnc2lnbnVwJywKICAgICAgfSkKCiAgICAgIGlmICh2ZXJpZnlFcnIpIHsKICAgICAgICAv' +
  'LyBPTkUgTUVTU0FHRSwgQkVDQVVTRSBTVVBBQkFTRSBPTkxZIEdJVkVTIFVTIE9ORSBBTlNXRVIuIEEgbWlzdHlwZWQKICAgICAg' +
  'ICAvLyBjb2RlIGFuZCBhIHN0YWxlIGNvZGUgYm90aCBjb21lIGJhY2sgYXMgIlRva2VuIGhhcyBleHBpcmVkIG9yIGlzCiAgICAg' +
  'ICAgLy8gaW52YWxpZCIsIHNvIHRoZSBvbGQgdGVzdCBmb3IgdGhlIHdvcmQgImV4cGlyZWQiIG1hdGNoZWQgQk9USCBhbmQKICAg' +
  'ICAgICAvLyB0b2xkIHBlb3BsZSB0aGVpciBjb2RlIGhhZCBydW4gb3V0IHdoZW4gdGhleSBoYWQgc2ltcGx5IGZ1bWJsZWQgYQog' +
  'ICAgICAgIC8vIGRpZ2l0LiBDaGF0IDQwIGxvc3QgYSBsb25nIHN0cmV0Y2ggY2hhc2luZyB0aGF0ICh0aGUgcmVhbCBmYXVsdAog' +
  'ICAgICAgIC8vIHRoZW4gd2FzIGFuIDgtZGlnaXQgY29kZSB0eXBlZCBpbnRvIGEgNi1kaWdpdCBib3gsIGFuZCB0aGUgd29yZGlu' +
  'ZwogICAgICAgIC8vIHNlbnQgdXMgbG9va2luZyBpbiB0aGUgd3JvbmcgcGxhY2UgZW50aXJlbHkpLiBUaGUgd2F5IG91dCBpcyB0' +
  'aGUKICAgICAgICAvLyBzYW1lIHdoaWNoZXZlciBpdCBpczogbG9vayBhZ2Fpbiwgb3Igc2VuZCBhbm90aGVyLgogICAgICAgIHNl' +
  'dEVycm9yKAogICAgICAgICAgJ1RoYXQgY29kZSBkaWQgbm90IHdvcmsuIEl0IG1heSBiZSBtaXN0eXBlZCwgb3IgaXQgbWF5IGhh' +
  'dmUgZXhwaXJlZCDigJQgY2hlY2sgaXQsIG9yIHNlbmQgYW5vdGhlciBiZWxvdy4nLAogICAgICAgICkKICAgICAgICByZXR1cm4K' +
  'ICAgICAgfQoKICAgICAgLy8gdmVyaWZ5aW5nIHNpZ25zIHRoaXMgYnJvd3NlciBpbiwgc28gc3RyYWlnaHQgb24gdG8gbmFtaW5n' +
  'IHRoZSBjbHViCiAgICAgIHJvdXRlci5yZXBsYWNlKCcvc2V0dXAnKQogICAgfSBjYXRjaCB7CiAgICAgIHNldEVycm9yKCdDb3Vs' +
  'ZCBub3QgcmVhY2ggdGhlIHNlcnZlci4gQ2hlY2sgeW91ciBjb25uZWN0aW9uIGFuZCB0cnkgYWdhaW4uJykKICAgIH0gZmluYWxs' +
  'eSB7CiAgICAgIHNldEJ1c3koZmFsc2UpCiAgICB9CiAgfQoKICBhc3luYyBmdW5jdGlvbiByZXNlbmQoKSB7CiAgICBzZXRCdXN5' +
  'KHRydWUpCiAgICBzZXRFcnJvcihudWxsKQogICAgc2V0UmVzZW50KGZhbHNlKQogICAgdHJ5IHsKICAgICAgY29uc3QgeyBlcnJv' +
  'cjogcmVzZW5kRXJyIH0gPSBhd2FpdCBzdXBhYmFzZS5hdXRoLnJlc2VuZCh7CiAgICAgICAgdHlwZTogJ3NpZ251cCcsCiAgICAg' +
  'ICAgZW1haWw6IGVtYWlsLnRyaW0oKS50b0xvd2VyQ2FzZSgpLAogICAgICB9KQogICAgICBpZiAocmVzZW5kRXJyKSB7CiAgICAg' +
  'ICAgLy8gU3VwYWJhc2UncyBvd24gd29yZGluZyBsZWFrcyBpbnRlcm5hbHMgKCJGb3Igc2VjdXJpdHkgcHVycG9zZXMsIHlvdQog' +
  'ICAgICAgIC8vIGNhbiBvbmx5IHJlcXVlc3QgdGhpcyBhZnRlciA0NyBzZWNvbmRzIikuIFNheSB0aGUgdXNlZnVsIHBhcnQuCiAg' +
  'ICAgICAgY29uc3QgbSA9IHJlc2VuZEVyci5tZXNzYWdlLnRvTG93ZXJDYXNlKCkKICAgICAgICBzZXRFcnJvcigKICAgICAgICAg' +
  'IG0uaW5jbHVkZXMoJ3NlY3VyaXR5IHB1cnBvc2VzJykgfHwgbS5pbmNsdWRlcygncmF0ZSBsaW1pdCcpCiAgICAgICAgICAgID8g' +
  'J1RvbyBtYW55IHJlcXVlc3RzIGp1c3Qgbm93LiBXYWl0IGEgbWludXRlLCB0aGVuIHRyeSBhZ2Fpbi4nCiAgICAgICAgICAgIDog' +
  'J0NvdWxkIG5vdCBzZW5kIGEgbmV3IGNvZGUuIFRyeSBhZ2FpbiBpbiBhIG1vbWVudC4nLAogICAgICAgICkKICAgICAgICByZXR1' +
  'cm4KICAgICAgfQogICAgICBzZXRSZXNlbnQodHJ1ZSkKICAgIH0gY2F0Y2ggewogICAgICBzZXRFcnJvcignQ291bGQgbm90IHJl' +
  'YWNoIHRoZSBzZXJ2ZXIuIENoZWNrIHlvdXIgY29ubmVjdGlvbiBhbmQgdHJ5IGFnYWluLicpCiAgICB9IGZpbmFsbHkgewogICAg' +
  'ICBzZXRCdXN5KGZhbHNlKQogICAgfQogIH0KCiAgcmV0dXJuICgKICAgIDw+CiAgICAgIDxoMSBjbGFzc05hbWU9ImNlLXRpdGxl' +
  'Ij5FbnRlciB5b3VyIGNvZGUuPC9oMT4KICAgICAgPHAgY2xhc3NOYW1lPSJjZS1sZWRlIj4KICAgICAgICBXZSBoYXZlIGVtYWls' +
  'ZWQgeW91IGEgc2l4LWRpZ2l0IGNvZGUuIFR5cGUgaXQgaW4gYW5kIHlvdXIgY2x1YiBpcwogICAgICAgIHdhaXRpbmcuCiAgICAg' +
  'IDwvcD4KCiAgICAgIDxkaXYgY2xhc3NOYW1lPSJjZS1maWVsZHMiPgogICAgICAgIDxsYWJlbCBjbGFzc05hbWU9ImNlLWZpZWxk' +
  'Ij4KICAgICAgICAgIDxzcGFuPkVtYWlsPC9zcGFuPgogICAgICAgICAgPGlucHV0CiAgICAgICAgICAgIHR5cGU9ImVtYWlsIgog' +
  'ICAgICAgICAgICB2YWx1ZT17ZW1haWx9CiAgICAgICAgICAgIGF1dG9Db21wbGV0ZT0iZW1haWwiCiAgICAgICAgICAgIGlucHV0' +
  'TW9kZT0iZW1haWwiCiAgICAgICAgICAgIG9uQ2hhbmdlPXsoZSkgPT4gc2V0RW1haWwoZS50YXJnZXQudmFsdWUpfQogICAgICAg' +
  'ICAgICBwbGFjZWhvbGRlcj0ieW91QGV4YW1wbGUuY29tIgogICAgICAgICAgLz4KICAgICAgICA8L2xhYmVsPgoKICAgICAgICA8' +
  'bGFiZWwgY2xhc3NOYW1lPSJjZS1maWVsZCI+CiAgICAgICAgICA8c3Bhbj5Db2RlPC9zcGFuPgogICAgICAgICAgPGlucHV0CiAg' +
  'ICAgICAgICAgIHR5cGU9InRleHQiCiAgICAgICAgICAgIHZhbHVlPXtjb2RlfQogICAgICAgICAgICBpbnB1dE1vZGU9Im51bWVy' +
  'aWMiCiAgICAgICAgICAgIGF1dG9Db21wbGV0ZT0ib25lLXRpbWUtY29kZSIKICAgICAgICAgICAgbWF4TGVuZ3RoPXs2fQogICAg' +
  'ICAgICAgICBvbkNoYW5nZT17KGUpID0+IHNldENvZGUoZS50YXJnZXQudmFsdWUucmVwbGFjZSgvXEQvZywgJycpKX0KICAgICAg' +
  'ICAgICAgcGxhY2Vob2xkZXI9IjEyMzQ1NiIKICAgICAgICAgIC8+CiAgICAgICAgPC9sYWJlbD4KICAgICAgPC9kaXY+CgogICAg' +
  'ICB7ZXJyb3IgJiYgKAogICAgICAgIDxwIGNsYXNzTmFtZT0iY2UtZXJyb3IiIHJvbGU9ImFsZXJ0Ij4KICAgICAgICAgIHtlcnJv' +
  'cn0KICAgICAgICA8L3A+CiAgICAgICl9CgogICAgICB7cmVzZW50ICYmICgKICAgICAgICA8cCBjbGFzc05hbWU9ImNlLW5vdGUi' +
  'IHJvbGU9InN0YXR1cyI+CiAgICAgICAgICBBIG5ldyBjb2RlIGlzIG9uIGl0cyB3YXkuCiAgICAgICAgPC9wPgogICAgICApfQoK' +
  'ICAgICAgPGJ1dHRvbgogICAgICAgIGNsYXNzTmFtZT0iY2UtZ28iCiAgICAgICAgb25DbGljaz17Y29uZmlybX0KICAgICAgICBk' +
  'aXNhYmxlZD17YnVzeSB8fCBjb2RlLmxlbmd0aCAhPT0gNiB8fCAhZW1haWx9CiAgICAgID4KICAgICAgICB7YnVzeSA/ICdDaGVj' +
  'a2luZycgOiAnQ29uZmlybSd9CiAgICAgIDwvYnV0dG9uPgoKICAgICAgPHAgY2xhc3NOYW1lPSJjZS1ub3RlIj4KICAgICAgICBO' +
  'byBjb2RlPyBMb29rIGluIHlvdXIgc3BhbSBmb2xkZXIg4oCUIGl0IGNvbWVzIGZyb20gaGVsbG9AdGFjdGl4Zm0uY29tLnsnICd9' +
  'CiAgICAgICAgPGJ1dHRvbiBjbGFzc05hbWU9ImNlLXBsYWluIiBvbkNsaWNrPXtyZXNlbmR9IGRpc2FibGVkPXtidXN5IHx8ICFl' +
  'bWFpbH0+CiAgICAgICAgICBTZW5kIGFub3RoZXIKICAgICAgICA8L2J1dHRvbj4KICAgICAgPC9wPgoKICAgICAgPHAgY2xhc3NO' +
  'YW1lPSJjZS1ub3RlIj4KICAgICAgICBBbHJlYWR5IGNvbmZpcm1lZD8gPExpbmsgaHJlZj0iL2xvZ2luIj5TaWduIGluPC9MaW5r' +
  'Pi4KICAgICAgPC9wPgogICAgPC8+CiAgKQp9CgpleHBvcnQgZGVmYXVsdCBmdW5jdGlvbiBDb25maXJtUGFnZSgpIHsKICByZXR1' +
  'cm4gKAogICAgPG1haW4gY2xhc3NOYW1lPSJjZS1wYWdlIj4KICAgICAgPHN0eWxlPntjc3N9PC9zdHlsZT4KICAgICAgPGRpdiBj' +
  'bGFzc05hbWU9ImNlLWZyYW1lIj4KICAgICAgICA8cCBjbGFzc05hbWU9ImNlLW1hcmsiPlRhY3RpeCBGTTwvcD4KICAgICAgICA8' +
  'U3VzcGVuc2UgZmFsbGJhY2s9ezxwIGNsYXNzTmFtZT0iY2UtbGVkZSI+TG9hZGluZy48L3A+fT4KICAgICAgICAgIDxDb25maXJt' +
  'Rm9ybSAvPgogICAgICAgIDwvU3VzcGVuc2U+CiAgICAgIDwvZGl2PgogICAgPC9tYWluPgogICkKfQoKY29uc3QgY3NzID0gYApA' +
  'aW1wb3J0IHVybCgnaHR0cHM6Ly9mb250cy5nb29nbGVhcGlzLmNvbS9jc3MyP2ZhbWlseT1CYXJsb3c6d2dodEA0MDA7NTAwJmZh' +
  'bWlseT1CYXJsb3crU2VtaStDb25kZW5zZWQ6d2dodEA1MDA7NjAwOzcwMCZkaXNwbGF5PXN3YXAnKTsKCi5jZS1wYWdlIHsKICAt' +
  'LXBpdGNoOiAgIzBCMTcxMjsKICAtLXJhaXNlZDogIzEzMjAxOTsKICAtLXJ1bGU6ICAgIzI2MzcyRDsKICAtLWNyZWFtOiAgI0VE' +
  'RTdEOTsKICAtLW11dGVkOiAgIzg2OUE4RDsKICAtLWxhbXA6ICAgI0U5QTEzQjsKCiAgbWluLWhlaWdodDogMTAwZHZoOwogIGJh' +
  'Y2tncm91bmQ6IHZhcigtLXBpdGNoKTsKICBjb2xvcjogdmFyKC0tY3JlYW0pOwogIGZvbnQtZmFtaWx5OiAnQmFybG93Jywgc3lz' +
  'dGVtLXVpLCBzYW5zLXNlcmlmOwogIGRpc3BsYXk6IGZsZXg7CiAganVzdGlmeS1jb250ZW50OiBjZW50ZXI7CiAgcGFkZGluZzog' +
  'MnJlbSAxLjI1cmVtIDNyZW07Cn0KCi5jZS1mcmFtZSB7IHdpZHRoOiAxMDAlOyBtYXgtd2lkdGg6IDI2cmVtOyB9CgouY2UtbWFy' +
  'ayB7CiAgZm9udC1mYW1pbHk6ICdCYXJsb3cgU2VtaSBDb25kZW5zZWQnLCBzeXN0ZW0tdWksIHNhbnMtc2VyaWY7CiAgZm9udC13' +
  'ZWlnaHQ6IDcwMDsKICBmb250LXNpemU6IDAuOTVyZW07CiAgY29sb3I6IHZhcigtLW11dGVkKTsKICBtYXJnaW46IDAgMCAzcmVt' +
  'Owp9CgouY2UtdGl0bGUgewogIGZvbnQtZmFtaWx5OiAnQmFybG93IFNlbWkgQ29uZGVuc2VkJywgc3lzdGVtLXVpLCBzYW5zLXNl' +
  'cmlmOwogIGZvbnQtd2VpZ2h0OiA3MDA7CiAgZm9udC1zaXplOiBjbGFtcCgyLjRyZW0sIDExdncsIDMuMnJlbSk7CiAgbGluZS1o' +
  'ZWlnaHQ6IDAuOTg7CiAgbWFyZ2luOiAwIDAgMC44NXJlbTsKfQoKLmNlLWxlZGUgewogIGZvbnQtc2l6ZTogMXJlbTsKICBsaW5l' +
  'LWhlaWdodDogMS41NTsKICBjb2xvcjogdmFyKC0tbXV0ZWQpOwogIG1hcmdpbjogMCAwIDIuNXJlbTsKICBtYXgtd2lkdGg6IDM0' +
  'Y2g7Cn0KCi5jZS1maWVsZHMgeyBkaXNwbGF5OiBmbGV4OyBmbGV4LWRpcmVjdGlvbjogY29sdW1uOyBnYXA6IDEuNzVyZW07IH0K' +
  'Ci5jZS1maWVsZCB7IGRpc3BsYXk6IGJsb2NrOyB9CgouY2UtZmllbGQgc3BhbiB7CiAgZGlzcGxheTogYmxvY2s7CiAgZm9udC1m' +
  'YW1pbHk6ICdCYXJsb3cgU2VtaSBDb25kZW5zZWQnLCBzeXN0ZW0tdWksIHNhbnMtc2VyaWY7CiAgZm9udC13ZWlnaHQ6IDYwMDsK' +
  'ICBmb250LXNpemU6IDAuOTVyZW07CiAgY29sb3I6IHZhcigtLW11dGVkKTsKICBtYXJnaW4tYm90dG9tOiAwLjRyZW07Cn0KCi5j' +
  'ZS1maWVsZCBpbnB1dCB7CiAgd2lkdGg6IDEwMCU7CiAgYm94LXNpemluZzogYm9yZGVyLWJveDsKICBiYWNrZ3JvdW5kOiB0cmFu' +
  'c3BhcmVudDsKICBib3JkZXI6IDA7CiAgYm9yZGVyLWJvdHRvbTogMXB4IHNvbGlkIHZhcigtLXJ1bGUpOwogIGNvbG9yOiB2YXIo' +
  'LS1jcmVhbSk7CiAgZm9udC1mYW1pbHk6IGluaGVyaXQ7CiAgZm9udC1zaXplOiAxLjE1cmVtOwogIHBhZGRpbmc6IDAuMzVyZW0g' +
  'MCAwLjU1cmVtOwogIGJvcmRlci1yYWRpdXM6IDA7Cn0KCi5jZS1maWVsZCBpbnB1dDo6cGxhY2Vob2xkZXIgeyBjb2xvcjogIzRF' +
  'NjE1NzsgfQouY2UtZmllbGQgaW5wdXQ6Zm9jdXMgeyBvdXRsaW5lOiBub25lOyBib3JkZXItYm90dG9tLWNvbG9yOiB2YXIoLS1s' +
  'YW1wKTsgfQoKLmNlLWdvIHsKICB3aWR0aDogMTAwJTsKICBtYXJnaW4tdG9wOiAyLjVyZW07CiAgYmFja2dyb3VuZDogdmFyKC0t' +
  'bGFtcCk7CiAgY29sb3I6ICMxNDEwMEE7CiAgYm9yZGVyOiAwOwogIGJvcmRlci1yYWRpdXM6IDJweDsKICBmb250LWZhbWlseTog' +
  'J0JhcmxvdyBTZW1pIENvbmRlbnNlZCcsIHN5c3RlbS11aSwgc2Fucy1zZXJpZjsKICBmb250LXdlaWdodDogNzAwOwogIGZvbnQt' +
  'c2l6ZTogMS4ycmVtOwogIHBhZGRpbmc6IDAuOTVyZW0gMXJlbTsKICBjdXJzb3I6IHBvaW50ZXI7Cn0KLmNlLWdvOmRpc2FibGVk' +
  'IHsgb3BhY2l0eTogMC41OyBjdXJzb3I6IGRlZmF1bHQ7IH0KCi5jZS1lcnJvciB7CiAgbWFyZ2luOiAxLjVyZW0gMCAwOwogIHBh' +
  'ZGRpbmc6IDAuN3JlbSAwLjg1cmVtOwogIGJhY2tncm91bmQ6IHZhcigtLXJhaXNlZCk7CiAgYm9yZGVyLWxlZnQ6IDJweCBzb2xp' +
  'ZCAjRDQ2NzRBOwogIGZvbnQtc2l6ZTogMC45NXJlbTsKICBsaW5lLWhlaWdodDogMS40NTsKfQoKLmNlLW5vdGUgewogIG1hcmdp' +
  'bjogMS4yNXJlbSAwIDA7CiAgZm9udC1zaXplOiAwLjlyZW07CiAgbGluZS1oZWlnaHQ6IDEuNTU7CiAgY29sb3I6IHZhcigtLW11' +
  'dGVkKTsKfQouY2Utbm90ZSBhIHsgY29sb3I6IHZhcigtLWxhbXApOyB9CgouY2UtcGxhaW4gewogIGJhY2tncm91bmQ6IG5vbmU7' +
  'CiAgYm9yZGVyOiAwOwogIHBhZGRpbmc6IDA7CiAgY29sb3I6IHZhcigtLWxhbXApOwogIGZvbnQ6IGluaGVyaXQ7CiAgY3Vyc29y' +
  'OiBwb2ludGVyOwogIHRleHQtZGVjb3JhdGlvbjogdW5kZXJsaW5lOwp9Ci5jZS1wbGFpbjpkaXNhYmxlZCB7IG9wYWNpdHk6IDAu' +
  'NTsgY3Vyc29yOiBkZWZhdWx0OyB9CmAK';

if (!fs.existsSync(TARGET)) {
  console.log('Could not find ' + TARGET);
  console.log('Run this from the club-empire folder.');
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

const current = fs.readFileSync(TARGET, 'utf8');

if (current.indexOf(NEW_MARKER) !== -1) {
  console.log('This fix is already in ' + TARGET + '.');
  console.log('Nothing was changed.');
  process.exit(0);
}

if (current.indexOf(OLD_MARKER) === -1) {
  console.log('Did not find the expected code in ' + TARGET + '.');
  console.log('The file is not the version this script was built against.');
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

fs.writeFileSync(TARGET, Buffer.from(CONTENT_B64, 'base64').toString('utf8'));
console.log('Updated ' + TARGET);
console.log('Done.');
