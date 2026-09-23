/**
 * install-clock-hold.js  —  Tactix FM
 *
 * WHY THIS EXISTS
 *
 * Ola, chat 41: "when I did the subs at half time, and play resumed, it showed
 * like 51' and then jumped back to 45'."
 *
 * The clock held at the pause minute while paused_until was still in the
 * future. But the thing that actually gives the match its time back --
 * resumeAfterPause, which pushes started_at forward by however long the match
 * stood still -- only runs when someone loads the page. In the gap between the
 * 30 seconds expiring and that resume landing, the old test had let go, so the
 * minute was worked out from an unshifted started_at that still counted the
 * paused half-minute as match time. Hence 51', then back to 45'.
 *
 * The fix is one line: hold while pause_started_at is set, not while
 * paused_until is in the future. The resume clears pause_minute,
 * pause_started_at and paused_until together, so the hold ends exactly when the
 * match really restarts.
 *
 * MEASURED, simulating a pause at 45' with the resume landing 12 seconds late:
 * the old clock ran 45 → 52, 53, 54, 55 → 45 → 46. The new one runs 45 → 45 →
 * 46. It never goes backwards.
 *
 * WHAT CHANGES  (lib/liveMatch.ts only, inside minuteNow)
 *
 * SAFE TO RUN TWICE.
 */

const fs = require('fs');
const path = require('path');

const TARGET = path.join('lib', 'liveMatch.ts');
const OLD_MARKER = 'if (paused > at && m.pause_minute !== null) return m.pause_minute';
const NEW_MARKER = 'if (m.pause_minute !== null && m.pause_started_at) return m.pause_minute';

const CONTENT_B64 =
    'LyoqCiAqIFRhY3RpeCBGTSDigJQgYSBsaXZlIG1hdGNoJ3MgbW9tZW50cywgcGF1c2VzIGFuZCBjaGFuZ2VzCiAqCiAqIFRoZSBz' +
    'ZXJ2ZXIgaXMgdGhlIG9ubHkgcGxhY2UgdGhhdCBrbm93cyBhIGxpdmUgbWF0Y2gncyBmdXR1cmUuIFRoaXMgZGVjaWRlcwogKiB3' +
    'aGF0IGhhcyBoYXBwZW5lZCBieSBub3csIGFuZCBoYW5kbGVzIGEgbWFuYWdlcidzIGNoYW5nZXMgZHVyaW5nIHRoZSBtYXRjaAog' +
    'KiAoY2hhdCAzOSk6CiAqCiAqICAgLSBBIG1hbmFnZXIgYXNrcyBmb3IgYSBwYXVzZS4gSXQgc3RhcnRzIGF0IHRoZSBuZXh0IFNU' +
    'T1BQQUdFIChhIGZvdWwsCiAqICAgICBjYXJkLCBjb3JuZXIsIG9mZnNpZGUsIGdvYWwgb3IgaGFsZiB0aW1lKSB0aGF0IGhhcyBu' +
    'b3QgYmVlbiBzaG93biB5ZXQuCiAqICAgLSBUaGUgcGF1c2UgZnJlZXplcyB0aGUgY2xvY2sgZm9yIEJPVEggY2x1YnMgZm9yIDMw' +
    'IHNlY29uZHMsIG9yIHVudGlsCiAqICAgICBldmVyeSBtYW5hZ2VyIGludm9sdmVkIHNheXMgRG9uZS4KICogICAtIER1cmluZyBh' +
    'IHBhdXNlIGEgbWFuYWdlciBtYXkgY2hhbmdlIHRhY3RpYyBhbmQgbWFrZSBzdWJzdGl0dXRpb25zCiAqICAgICAoNSBhIG1hdGNo' +
    'LCBmcm9tIHRoZSA3IG9uIHRoZSBiZW5jaCBvbmx5KS4KICogICAtIFdoZW4gcGxheSByZXN1bWVzLCB0aGUgUkVTVCBvZiB0aGUg' +
    'bWF0Y2ggaXMgcGxheWVkIGFnYWluIGZyb20gdGhhdAogKiAgICAgbWludXRlIHdpdGggdGhlIG5ldyB0YWN0aWNzIGFuZCBwbGF5' +
    'ZXJzLCBrZWVwaW5nIHRoZSBzY29yZSwgY2FyZHMgYW5kCiAqICAgICBzdGF0cyBzbyBmYXIuIFRoZSB1bnNlZW4gZnV0dXJlIGlz' +
    'IHJlcGxhY2VkLgogKgogKiBQYXVzZWQgdGltZSBpcyBhZGRlZCB0byBgZnVsbF90aW1lX2F0YCwgc28gYSBwYXVzZWQgbWF0Y2gg' +
    'c2ltcGx5IGVuZHMgbGF0ZXIuCiAqLwoKaW1wb3J0IHsgc3VwYWJhc2VBZG1pbiB9IGZyb20gJy4vc3VwYWJhc2VBZG1pbicKaW1w' +
    'b3J0IHsgc2ltdWxhdGVNYXRjaCwgdHlwZSBNYXRjaFN0YXRlIH0gZnJvbSAnLi9lbmdpbmUvbWF0Y2gtZW5naW5lJwppbXBvcnQg' +
    'eyBhdHRyaWJ1dGVzRnJvbSB9IGZyb20gJy4vZW5naW5lL2F0dHJpYnV0ZXMnCmltcG9ydCB0eXBlIHsgTWF0Y2hFdmVudCwgVGVh' +
    'bSwgVGFjdGljLCBQb3NpdGlvbiB9IGZyb20gJy4vZW5naW5lL3R5cGVzJwppbXBvcnQgeyBTRUNPTkRTX1BFUl9NSU5VVEUgfSBm' +
    'cm9tICcuL3BsYXlNYXRjaCcKCmV4cG9ydCBjb25zdCBQQVVTRV9TRUNPTkRTID0gMzAKZXhwb3J0IGNvbnN0IE1BWF9TVUJTID0g' +
    'NQpleHBvcnQgY29uc3QgTUFYX1BBVVNFUyA9IDMKCmNvbnN0IFRBQ1RJQ1M6IFRhY3RpY1tdID0gWydhdHRhY2tpbmcnLCAnYmFs' +
    'YW5jZWQnLCAnZGVmZW5zaXZlJywgJ2NvdW50ZXInXQoKLyoqIE1vbWVudHMgd2hlcmUgdGhlIGJhbGwgaXMgb3V0IG9mIHBsYXks' +
    'IHNvIGNoYW5nZXMgY2FuIGJlIG1hZGUuICovCmNvbnN0IFNUT1BQQUdFUyA9IFsKICAnZm91bCcsICd5ZWxsb3dfY2FyZCcsICdy' +
    'ZWRfY2FyZCcsICdjb3JuZXInLCAnb2Zmc2lkZScsCiAgJ2dvYWwnLCAnb3duX2dvYWwnLCAncGVuYWx0eV9nb2FsJywgJ3BlbmFs' +
    'dHlfbWlzc2VkJywgJ2hhbGZfdGltZScsCl0KCmV4cG9ydCBpbnRlcmZhY2UgTWF0Y2hSb3cgewogIHBhdXNlX3N0YXJ0ZWRfYXQ/' +
    'OiBzdHJpbmcgfCBudWxsCiAgaWQ6IHN0cmluZwogIHN0YXR1czogc3RyaW5nCiAgbWF0Y2hfZGF0ZTogc3RyaW5nIHwgbnVsbAog' +
    'IHN0YXJ0ZWRfYXQ6IHN0cmluZyB8IG51bGwKICBmdWxsX3RpbWVfYXQ6IHN0cmluZyB8IG51bGwKICBob21lX2NsdWJfaWQ6IHN0' +
    'cmluZwogIGF3YXlfY2x1Yl9pZDogc3RyaW5nCiAgaG9tZV9zY29yZTogbnVtYmVyIHwgbnVsbAogIGF3YXlfc2NvcmU6IG51bWJl' +
    'ciB8IG51bGwKICBjb21tZW50YXJ5OiB1bmtub3duCiAgZW5naW5lX3N0YXRlOiB1bmtub3duCiAgcGF1c2VkX3VudGlsOiBzdHJp' +
    'bmcgfCBudWxsCiAgcGF1c2VfbWludXRlOiBudW1iZXIgfCBudWxsCiAgcGF1c2VfcmVxdWVzdHM6IFJlY29yZDxzdHJpbmcsIHVu' +
    'a25vd24+IHwgbnVsbAogIHN1YnNfdXNlZDogUmVjb3JkPHN0cmluZywgbnVtYmVyPiB8IG51bGwKICByZWFkeTogUmVjb3JkPHN0' +
    'cmluZywgYm9vbGVhbj4gfCBudWxsCiAgbGluZXVwX2JlZm9yZTogdW5rbm93bgogIC8qKgogICAqIEEgc2hhcGUgb3IgYSB0YWN0' +
    'aWMgY2hvc2VuIERVUklORyB0aGlzIG1hdGNoIGJlbG9uZ3MgdG8gVEhJUyBNQVRDSCBPTkxZCiAgICogKGNoYXQgNDEsIE9sYSdz' +
    'IGRlY2lzaW9uKS4gTnVsbCBtZWFucyB0aGUgY2x1YidzIHN0YW5kaW5nIGNob2ljZS4gVGhlc2UKICAgKiB1c2VkIHRvIGJlIHdy' +
    'aXR0ZW4gc3RyYWlnaHQgb250byB0aGUgY2x1Yiwgc28gYSA3MHRoLW1pbnV0ZSBzd2l0Y2ggYmVjYW1lCiAgICogdGhlIGNsdWIn' +
    'cyBwZXJtYW5lbnQgZm9ybWF0aW9uIC0tIGFuZCBiZWNhdXNlIGEgbWlzbWF0Y2hlZCBzaGFwZSBpcwogICAqIGRlbGliZXJhdGVs' +
    'eSBhbGxvd2VkIG1pZC1tYXRjaCwgdGhlIHNxdWFkIHBhZ2Ugd2FzIHRoZW4gbGVmdCByZWZ1c2luZwogICAqIGV2ZXJ5IHN3YXAs' +
    'IGtlZXBlciBmb3Iga2VlcGVyIGluY2x1ZGVkLgogICAqLwogIGhvbWVfZm9ybWF0aW9uPzogc3RyaW5nIHwgbnVsbAogIGF3YXlf' +
    'Zm9ybWF0aW9uPzogc3RyaW5nIHwgbnVsbAogIGhvbWVfdGFjdGljPzogc3RyaW5nIHwgbnVsbAogIGF3YXlfdGFjdGljPzogc3Ry' +
    'aW5nIHwgbnVsbAp9CgpleHBvcnQgY29uc3QgaXNTdG9wcGFnZSA9IChlOiBNYXRjaEV2ZW50KSA9PiBTVE9QUEFHRVMuaW5jbHVk' +
    'ZXMoZS50eXBlKQoKLyoqCiAqIEhvdyBtYW55IG1hdGNoIG1pbnV0ZXMgaGF2ZSBiZWVuIHNob3duLgogKgogKiBUaGUgY2xvY2sg' +
    'cnVucyBmcm9tIHN0YXJ0ZWRfYXQ6IHdoZW4gdGhlIGVuZ2luZSBhY3R1YWxseSBwbGF5ZWQgdGhlIG1hdGNoLAogKiBwdXNoZWQg' +
    'bGF0ZXIgYnkgaG93ZXZlciBsb25nIHRoZSBtYXRjaCBoYXMgc3BlbnQgcGF1c2VkLiBJdCBpcyBOT1Qgd29ya2VkCiAqIGJhY2sg' +
    'ZnJvbSBmdWxsIHRpbWUgLS0gcmVwbGF5aW5nIHRoZSByZXN0IG9mIGEgbWF0Y2ggYWZ0ZXIgYSBjaGFuZ2UgbWFrZXMKICogdGhl' +
    'IG1hdGNoIGxvbmdlciwgd2hpY2ggdXNlZCB0byBtYWtlIHRoZSBjbG9jayBqdW1wIGZvcndhcmQuCiAqLwpleHBvcnQgZnVuY3Rp' +
    'b24gbWludXRlTm93KG06IE1hdGNoUm93LCBhdCA9IERhdGUubm93KCkpOiBudW1iZXIgewogIC8qKgogICAqIFRoZSBjbG9jayBz' +
    'dGFuZHMgc3RpbGwgZnJvbSB0aGUgbW9tZW50IGEgcGF1c2UgYmVnaW5zIHVudGlsIHRoZSBtb21lbnQgdGhlCiAgICogbWF0Y2gg' +
    'aXMgYWN0dWFsbHkgcmVzdW1lZCAtLSBOT1QgdW50aWwgdGhlIDMwIHNlY29uZHMgYXJlIHVwLgogICAqCiAgICogVGhvc2UgYXJl' +
    'IGRpZmZlcmVudCBpbnN0YW50cy4gcmVzdW1lQWZ0ZXJQYXVzZSBpcyB3aGF0IHB1c2hlcyBzdGFydGVkX2F0CiAgICogZm9yd2Fy' +
    'ZCBieSB0aGUgdGltZSB0aGUgbWF0Y2ggc3Rvb2Qgc3RpbGwsIGFuZCBpdCBvbmx5IHJ1bnMgd2hlbiBzb21lb25lCiAgICogbG9h' +
    'ZHMgdGhlIHBhZ2UuIEluIHRoZSBnYXAgYmV0d2VlbiB0aGUgcGF1c2UgZXhwaXJpbmcgYW5kIHRoYXQgcmVzdW1lCiAgICogbGFu' +
    'ZGluZywgdGhlIG9sZCB0ZXN0IChwYXVzZWRfdW50aWwgPiBub3cpIGhhZCBhbHJlYWR5IGxldCBnbywgc28gdGhlIGNsb2NrCiAg' +
    'ICogd2FzIHdvcmtlZCBvdXQgZnJvbSBhbiB1bnNoaWZ0ZWQgc3RhcnRlZF9hdCAtLSB3aGljaCBzdGlsbCBjb3VudGVkIHRoZQog' +
    'ICAqIHBhdXNlZCBoYWxmLW1pbnV0ZSBhcyBtYXRjaCB0aW1lLiBPbGEgc2F3IGl0IGF0IGhhbGYgdGltZSBpbiBjaGF0IDQxOiB0' +
    'aGUKICAgKiBjbG9jayByZWFkIDUxJywgdGhlbiBkcm9wcGVkIGJhY2sgdG8gNDUnIHdoZW4gdGhlIHJlc3VtZSBhcnJpdmVkLgog' +
    'ICAqCiAgICogcGF1c2VfbWludXRlLCBwYXVzZV9zdGFydGVkX2F0IGFuZCBwYXVzZWRfdW50aWwgYXJlIGFsbCBjbGVhcmVkIHRv' +
    'Z2V0aGVyIGJ5CiAgICogdGhlIHJlc3VtZSwgc28gaG9sZGluZyB3aGlsZSBwYXVzZV9zdGFydGVkX2F0IGlzIHNldCBjbG9zZXMg' +
    'dGhlIGdhcC4KICAgKi8KICBpZiAobS5wYXVzZV9taW51dGUgIT09IG51bGwgJiYgbS5wYXVzZV9zdGFydGVkX2F0KSByZXR1cm4g' +
    'bS5wYXVzZV9taW51dGUKCiAgY29uc3Qgc3RhcnQgPSBtLnN0YXJ0ZWRfYXQKICAgID8gbmV3IERhdGUobS5zdGFydGVkX2F0KS5n' +
    'ZXRUaW1lKCkKICAgIDogbS5tYXRjaF9kYXRlCiAgICAgID8gbmV3IERhdGUobS5tYXRjaF9kYXRlKS5nZXRUaW1lKCkKICAgICAg' +
    'OiBOYU4KICBpZiAoIU51bWJlci5pc0Zpbml0ZShzdGFydCkpIHJldHVybiAwCgogIHJldHVybiBNYXRoLm1heCgwLCBNYXRoLmZs' +
    'b29yKChhdCAtIHN0YXJ0KSAvIChTRUNPTkRTX1BFUl9NSU5VVEUgKiAxMDAwKSkpCn0KCi8qKiBFdmVyeXRoaW5nIHRoYXQgaGFz' +
    'IGhhcHBlbmVkIGJ5IG5vdy4gKi8KZXhwb3J0IGZ1bmN0aW9uIHNob3duRXZlbnRzKG06IE1hdGNoUm93LCBhdCA9IERhdGUubm93' +
    'KCkpOiBNYXRjaEV2ZW50W10gewogIGNvbnN0IGV2ZW50cyA9IChBcnJheS5pc0FycmF5KG0uY29tbWVudGFyeSkgPyBtLmNvbW1l' +
    'bnRhcnkgOiBbXSkgYXMgTWF0Y2hFdmVudFtdCiAgY29uc3QgbWludXRlID0gbWludXRlTm93KG0sIGF0KQogIHJldHVybiBldmVu' +
    'dHMuZmlsdGVyKChlKSA9PiBOdW1iZXIoZS5taW51dGUpIDw9IG1pbnV0ZSkKfQoKLyoqCiAqIFRoZSBmaXJzdCBzdG9wcGFnZSBh' +
    'dCBvciBhZnRlciBhIGdpdmVuIG1pbnV0ZS4gVXNlZCB3aGVuIGEgbWFuYWdlciBhc2tzIGZvcgogKiBhIHBhdXNlOiB0aGUgbWlu' +
    'dXRlIGlzIGZpeGVkIFRIRU4sIHNvIHRoZSBwYXVzZSBjYW5ub3Qga2VlcCBiZWluZyBtaXNzZWQKICogYmV0d2VlbiBvbmUgY2hl' +
    'Y2sgYW5kIHRoZSBuZXh0LgogKi8KZXhwb3J0IGZ1bmN0aW9uIHN0b3BwYWdlRnJvbShtOiBNYXRjaFJvdywgZnJvbU1pbnV0ZTog' +
    'bnVtYmVyKTogTWF0Y2hFdmVudCB8IG51bGwgewogIGNvbnN0IGV2ZW50cyA9IChBcnJheS5pc0FycmF5KG0uY29tbWVudGFyeSkg' +
    'PyBtLmNvbW1lbnRhcnkgOiBbXSkgYXMgTWF0Y2hFdmVudFtdCiAgcmV0dXJuIGV2ZW50cy5maW5kKChlKSA9PiBOdW1iZXIoZS5t' +
    'aW51dGUpID49IGZyb21NaW51dGUgJiYgaXNTdG9wcGFnZShlKSkgPz8gbnVsbAp9Cgphc3luYyBmdW5jdGlvbiB0ZWFtRm9yKAog' +
    'IGNsdWJJZDogc3RyaW5nLAogIGZvcm1hdGlvbk92ZXJyaWRlPzogc3RyaW5nIHwgbnVsbCwKICB0YWN0aWNPdmVycmlkZT86IHN0' +
    'cmluZyB8IG51bGwsCik6IFByb21pc2U8VGVhbT4gewogIGNvbnN0IHsgZGF0YTogY2x1YiwgZXJyb3I6IGNsdWJFcnIgfSA9IGF3' +
    'YWl0IHN1cGFiYXNlQWRtaW4KICAgIC5mcm9tKCdjbHVicycpCiAgICAuc2VsZWN0KCduYW1lLCBzZWxlY3RlZF9mb3JtYXRpb24s' +
    'IHNlbGVjdGVkX3RhY3RpYywgc3RhZGl1bV9sZXZlbCcpCiAgICAuZXEoJ2lkJywgY2x1YklkKQogICAgLm1heWJlU2luZ2xlKCkK' +
    'CiAgaWYgKGNsdWJFcnIgfHwgIWNsdWIpIHRocm93IG5ldyBFcnJvcignQ291bGQgbm90IHJlYWQgb25lIG9mIHRoZSBjbHVicy4n' +
    'KQoKICBjb25zdCB7IGRhdGE6IHBsYXllcnMsIGVycm9yOiBwbGF5ZXJFcnIgfSA9IGF3YWl0IHN1cGFiYXNlQWRtaW4KICAgIC5m' +
    'cm9tKCdwbGF5ZXJzJykKICAgIC8vIHdyaXR0ZW4gb3V0IGluIGZ1bGwgb24gcHVycG9zZTogU3VwYWJhc2UgdHlwZXMgdGhpcyBz' +
    'dHJpbmcgYXQgY29tcGlsZQogICAgLy8gdGltZSBhbmQgYSB2YXJpYWJsZSBpbiBpdCBicmVha3MgZXZlcnkgY29sdW1uIChjaGF0' +
    'IDQwKQogICAgLnNlbGVjdCgKICAgICAgJ25hbWUsIHBvc2l0aW9uLCBvdmVyYWxsX3JhdGluZywgcHJvZmlsZSwgZnJlc2huZXNz' +
    'LCBwYWNlLCBzaG9vdGluZywgcGFzc2luZywgZGVmZW5kaW5nLCBkcmliYmxpbmcsIHBoeXNpY2FsLCBmaW5pc2hpbmcsIGNyb3Nz' +
    'aW5nLCB0YWNrbGluZywgY29tcG9zdXJlLCBkZWNpc2lvbnMsIGxlYWRlcnNoaXAsIHdvcmtfcmF0ZSwgcG9zaXRpb25pbmcsIGFn' +
    'aWxpdHksIHN0YW1pbmEsIHN0cmVuZ3RoLCBqdW1waW5nLCBoYW5kbGluZywgcmVmbGV4ZXMsIGtpY2tpbmcnLAogICAgKQogICAg' +
    'LmVxKCdjbHViX2lkJywgY2x1YklkKQogICAgLmVxKCdzcXVhZF9yb2xlJywgJ1N0YXJ0aW5nIFhJJykKCiAgaWYgKHBsYXllckVy' +
    'cikgdGhyb3cgbmV3IEVycm9yKGBDb3VsZCBub3QgcmVhZCBhIHNxdWFkOiAke3BsYXllckVyci5tZXNzYWdlfWApCgogIC8vIHdo' +
    'YXQgdGhpcyBtYXRjaCBpcyBiZWluZyBwbGF5ZWQgd2l0aDogdGhlIGluLW1hdGNoIGNob2ljZSBpZiB0aGVyZSBpcwogIC8vIG9u' +
    'ZSwgb3RoZXJ3aXNlIHRoZSBjbHViJ3Mgc3RhbmRpbmcgY2hvaWNlCiAgY29uc3QgY2hvc2VuID0gdGFjdGljT3ZlcnJpZGUgPz8g' +
    'Y2x1Yi5zZWxlY3RlZF90YWN0aWMKICBjb25zdCB0YWN0aWMgPSBUQUNUSUNTLmluY2x1ZGVzKGNob3NlbiBhcyBUYWN0aWMpCiAg' +
    'ICA/IChjaG9zZW4gYXMgVGFjdGljKQogICAgOiAnYmFsYW5jZWQnCgogIHJldHVybiB7CiAgICBuYW1lOiBjbHViLm5hbWUsCiAg' +
    'ICBmb3JtYXRpb246IGZvcm1hdGlvbk92ZXJyaWRlID8/IGNsdWIuc2VsZWN0ZWRfZm9ybWF0aW9uID8/ICc0LTQtMicsCiAgICAv' +
    'LyBhIG1hdGNoIHRoYXQgcmVzdW1lcyBhZnRlciBhIHBhdXNlIG11c3QgYmUgcGxheWVkIGluIHRoZSBzYW1lIGdyb3VuZAogICAg' +
    'c3RhZGl1bTogY2x1Yi5zdGFkaXVtX2xldmVsID8/IDEsCiAgICB0YWN0aWMsCiAgICBwbGF5ZXJzOiAocGxheWVycyA/PyBbXSku' +
    'bWFwKChwKSA9PiAoewogICAgICBuYW1lOiBwLm5hbWUsCiAgICAgIHBvc2l0aW9uOiBwLnBvc2l0aW9uIGFzIFBvc2l0aW9uLAog' +
    'ICAgICByYXRpbmc6IHAub3ZlcmFsbF9yYXRpbmcsCiAgICAgIHByb2ZpbGU6IHAucHJvZmlsZSA/PyBudWxsLAogICAgICAvLyBo' +
    'b3cgbXVjaCBpcyBsZWZ0IGluIGhpcyBsZWdzIChjaGF0IDQwKQogICAgICBmcmVzaG5lc3M6IHR5cGVvZiBwLmZyZXNobmVzcyA9' +
    'PT0gJ251bWJlcicgPyBwLmZyZXNobmVzcyA6IDEwMCwKICAgICAgLy8gdGhlIHNhbWUgcmVhZGluZyBvZiBhIHBsYXllciBhcyBh' +
    'dCBraWNrb2ZmLCBzbyBhIG1hdGNoIHRoYXQgcmVzdW1lcwogICAgICAvLyBhZnRlciBhIHBhdXNlIHBsYXlzIG91dCBleGFjdGx5' +
    'IGFzIGl0IHdvdWxkIGhhdmUgZG9uZSAoY2hhdCA0MCkKICAgICAgYXR0cmlidXRlczogYXR0cmlidXRlc0Zyb20ocCBhcyB1bmtu' +
    'b3duIGFzIFJlY29yZDxzdHJpbmcsIHVua25vd24+KSwKICAgIH0pKSwKICB9Cn0KCi8qKgogKiBQbGF5IHRoZSByZXN0IG9mIHRo' +
    'ZSBtYXRjaCBmcm9tIHRoZSBwYXVzZSBtaW51dGUgd2l0aCB3aGF0ZXZlciBlYWNoIGNsdWIKICogbm93IGxvb2tzIGxpa2UsIGFu' +
    'ZCBzYXZlIGl0LiBFdmVyeXRoaW5nIGFscmVhZHkgc2hvd24gaXMga2VwdCBleGFjdGx5LgogKi8KZXhwb3J0IGFzeW5jIGZ1bmN0' +
    'aW9uIHJlc3VtZUFmdGVyUGF1c2UoCiAgbTogTWF0Y2hSb3csCiAgYW5ub3VuY2U6IE1hdGNoRXZlbnRbXSwKICBwYXVzZWRNc0lu' +
    'ID0gMCwKKTogUHJvbWlzZTx2b2lkPiB7CiAgLy8gSG93IGxvbmcgdGhlIG1hdGNoIHN0b29kIHN0aWxsLiBXb3JrZWQgb3V0IGZy' +
    'b20gcGF1c2Vfc3RhcnRlZF9hdCwgd2hpY2gKICAvLyB0aGUgZGF0YWJhc2UgcmVjb3JkcyB3aGVuIHRoZSBwYXVzZSBiZWdpbnMg' +
    'LS0gcGFzc2luZyBpdCBpbiBmcm9tIG91dHNpZGUKICAvLyB3YXMgYXJyaXZpbmcgYXMgemVybywgc28gdGhlIHBhdXNlZCBtaW51' +
    'dGVzIHdlcmUgYmVpbmcgc2tpcHBlZC4KICBjb25zdCBzdGFydGVkUGF1c2UgPSBtLnBhdXNlX3N0YXJ0ZWRfYXQgPyBuZXcgRGF0' +
    'ZShtLnBhdXNlX3N0YXJ0ZWRfYXQpLmdldFRpbWUoKSA6IDAKICBjb25zdCBlbmRlZFBhdXNlID0gbS5wYXVzZWRfdW50aWwgPyBu' +
    'ZXcgRGF0ZShtLnBhdXNlZF91bnRpbCkuZ2V0VGltZSgpIDogMAogIGNvbnN0IG1lYXN1cmVkID0KICAgIHN0YXJ0ZWRQYXVzZSA+' +
    'IDAgPyBNYXRoLm1heCgwLCBNYXRoLm1pbihEYXRlLm5vdygpLCBlbmRlZFBhdXNlIHx8IERhdGUubm93KCkpIC0gc3RhcnRlZFBh' +
    'dXNlKSA6IDAKICBjb25zdCBwYXVzZWRNcyA9IE1hdGgubWF4KHBhdXNlZE1zSW4sIG1lYXN1cmVkKQogIGNvbnN0IHN0YXRlID0g' +
    'bS5lbmdpbmVfc3RhdGUgYXMgTWF0Y2hTdGF0ZSB8IG51bGwKICBjb25zdCBldmVudHMgPSAoQXJyYXkuaXNBcnJheShtLmNvbW1l' +
    'bnRhcnkpID8gbS5jb21tZW50YXJ5IDogW10pIGFzIE1hdGNoRXZlbnRbXQoKICAvKioKICAgKiBORVZFUiBSRVBMQVkgQSBNSU5V' +
    'VEUgVEhBVCBIQVMgQUxSRUFEWSBCRUVOIFNIT1dOIChjaGF0IDQwKS4KICAgKgogICAqIFRoZSBwYXVzZSBtaW51dGUgaXMgZml4' +
    'ZWQgd2hlbiBhIG1hbmFnZXIgQVNLUyBmb3IgYSBwYXVzZSAtLSB0aGUgbmV4dAogICAqIHN0b3BwYWdlIC0tIGJ1dCB0aGUgcGF1' +
    'c2Ugb25seSBiaXRlcyB3aGVuIHRoZSBjbG9jayByZWFjaGVzIGl0LCBhbmQgdGhlCiAgICogcGFnZSBwb2xscyBldmVyeSAyIHNl' +
    'Y29uZHMgd2hpbGUgYSBtYXRjaCBtaW51dGUgbGFzdHMgNC4gU28gYnkgdGhlIHRpbWUKICAgKiBwbGF5IGFjdHVhbGx5IGZyb3pl' +
    'LCBtaW51dGVzIHBhc3QgdGhlIHBhdXNlIG1pbnV0ZSBoYWQgYWxyZWFkeSBiZWVuIHJlYWQKICAgKiBvdXQuIFJlcGxheWluZyBm' +
    'cm9tIHRoZSBwYXVzZSBtaW51dGUgcmV3cm90ZSB0aGVtLgogICAqCiAgICogT24gT2xhJ3MgcGhvbmUgdGhhdCBtZWFudCB3YXRj' +
    'aGluZyB0aGUgb3Bwb3NpdGlvbiBzY29yZSwgc2VlaW5nIDAtMSwgYW5kCiAgICogdGhlbiBoYXZpbmcgdGhlIGdvYWwgdGFrZW4g' +
    'YXdheSB3aGVuIHBsYXkgcmVzdGFydGVkLiBBIG1hbmFnZXIncyBtYXRjaCBoYXMKICAgKiB0byBiZSB0aGUgb25lIGhlIHdhdGNo' +
    'ZWQuCiAgICoKICAgKiBTbyB0aGUgcmVzdCBvZiB0aGUgbWF0Y2ggaXMgcmVwbGF5ZWQgZnJvbSB3aGljaGV2ZXIgaXMgbGF0ZXI6' +
    'IHRoZSBwYXVzZQogICAqIG1pbnV0ZSwgb3IgdGhlIG1pbnV0ZSB0aGUgY2xvY2sgaGFkIGFjdHVhbGx5IHJlYWNoZWQgd2hlbiB0' +
    'aGUgcGF1c2UgYmVnYW4uCiAgICovCiAgY29uc3Qgc3RhcnRlZE1zID0gbS5zdGFydGVkX2F0ID8gbmV3IERhdGUobS5zdGFydGVk' +
    'X2F0KS5nZXRUaW1lKCkgOiBOYU4KICBjb25zdCBwYXVzZUJlZ2FuTXMgPSBtLnBhdXNlX3N0YXJ0ZWRfYXQgPyBuZXcgRGF0ZSht' +
    'LnBhdXNlX3N0YXJ0ZWRfYXQpLmdldFRpbWUoKSA6IE5hTgogIGNvbnN0IG1pbnV0ZVdoZW5QYXVzZWQgPQogICAgTnVtYmVyLmlz' +
    'RmluaXRlKHN0YXJ0ZWRNcykgJiYgTnVtYmVyLmlzRmluaXRlKHBhdXNlQmVnYW5NcykKICAgICAgPyBNYXRoLm1heCgwLCBNYXRo' +
    'LmZsb29yKChwYXVzZUJlZ2FuTXMgLSBzdGFydGVkTXMpIC8gKFNFQ09ORFNfUEVSX01JTlVURSAqIDEwMDApKSkKICAgICAgOiAw' +
    'CgogIGNvbnN0IGtlZXBUbyA9IE1hdGgubWF4KG0ucGF1c2VfbWludXRlID8/IDAsIG1pbnV0ZVdoZW5QYXVzZWQpCiAgY29uc3Qg' +
    'ZnJvbSA9IGtlZXBUbyArIDEKCiAgLy8gZXZlcnl0aGluZyBhbHJlYWR5IHNob3duIHN0YXlzIGV4YWN0bHkgYXMgaXQgd2FzCiAg' +
    'Y29uc3Qga2VwdCA9IGV2ZW50cy5maWx0ZXIoKGUpID0+IE51bWJlcihlLm1pbnV0ZSkgPD0ga2VlcFRvKQoKICBjb25zdCByZXN1' +
    'bWVTdGF0ZTogTWF0Y2hTdGF0ZSA9IHsKICAgIGZyb21NaW51dGU6IGZyb20sCiAgICBldmVudHM6IGtlcHQsCiAgICBob21lU2Nv' +
    'cmU6IGtlcHQuZmlsdGVyKChlKSA9PiBlLnRlYW0gPT09ICdob21lJyAmJiBpc0dvYWwoZSkpLmxlbmd0aCwKICAgIGF3YXlTY29y' +
    'ZToga2VwdC5maWx0ZXIoKGUpID0+IGUudGVhbSA9PT0gJ2F3YXknICYmIGlzR29hbChlKSkubGVuZ3RoLAogICAgc3RhdHM6IHN0' +
    'YXRlPy5zdGF0cyA/PyBlbXB0eVN0YXRzKCksCiAgICBodEluanVyeTogc3RhdGU/Lmh0SW5qdXJ5ID8/IHN0b3BwYWdlRnJvbUV2' +
    'ZW50cyhrZXB0KSwKICAgIGhhbGZUaW1lRG9uZToga2VwdC5zb21lKChlKSA9PiBlLnR5cGUgPT09ICdoYWxmX3RpbWUnKSwKICB9' +
    'CgogIGNvbnN0IFtob21lLCBhd2F5XSA9IGF3YWl0IFByb21pc2UuYWxsKFsKICAgIHRlYW1Gb3IobS5ob21lX2NsdWJfaWQsIG0u' +
    'aG9tZV9mb3JtYXRpb24sIG0uaG9tZV90YWN0aWMpLAogICAgdGVhbUZvcihtLmF3YXlfY2x1Yl9pZCwgbS5hd2F5X2Zvcm1hdGlv' +
    'biwgbS5hd2F5X3RhY3RpYyksCiAgXSkKCiAgY29uc3QgcmVzdWx0ID0gc2ltdWxhdGVNYXRjaChob21lLCBhd2F5LCB7IHJlc3Vt' +
    'ZUZyb206IHJlc3VtZVN0YXRlLCBhbm5vdW5jZSB9KQoKICAvLyBUaGUgY2xvY2sgaXMgcHVzaGVkIGxhdGVyIGJ5IGhvd2V2ZXIg' +
    'bG9uZyB0aGUgbWF0Y2ggd2FzIHBhdXNlZCwgYW5kIGZ1bGwKICAvLyB0aW1lIGZvbGxvd3MgZnJvbSB0aGUgbmV3IHN0YXJ0LCBz' +
    'byB0aGUgbWludXRlIG9uIHNjcmVlbiBuZXZlciBqdW1wcy4KICBjb25zdCBzdGFydGVkQXQgPSBuZXcgRGF0ZSgKICAgIChtLnN0' +
    'YXJ0ZWRfYXQgPyBuZXcgRGF0ZShtLnN0YXJ0ZWRfYXQpLmdldFRpbWUoKSA6IERhdGUubm93KCkpICsgcGF1c2VkTXMsCiAgKQog' +
    'IGNvbnN0IGxhc3QgPSByZXN1bHQuZXZlbnRzLnJlZHVjZSgobiwgZSkgPT4gTWF0aC5tYXgobiwgTnVtYmVyKGUubWludXRlKSB8' +
    'fCAwKSwgOTApCiAgY29uc3QgZnVsbFRpbWVBdCA9IG5ldyBEYXRlKAogICAgc3RhcnRlZEF0LmdldFRpbWUoKSArIChsYXN0ICsg' +
    'MSkgKiBTRUNPTkRTX1BFUl9NSU5VVEUgKiAxMDAwLAogICkKCiAgY29uc3QgeyBlcnJvciB9ID0gYXdhaXQgc3VwYWJhc2VBZG1p' +
    'bgogICAgLmZyb20oJ21hdGNoZXMnKQogICAgLnVwZGF0ZSh7CiAgICAgIGhvbWVfc2NvcmU6IHJlc3VsdC5ob21lU2NvcmUsCiAg' +
    'ICAgIGF3YXlfc2NvcmU6IHJlc3VsdC5hd2F5U2NvcmUsCiAgICAgIGNvbW1lbnRhcnk6IHJlc3VsdC5ldmVudHMsCiAgICAgIG1h' +
    'dGNoX3N0YXRzOiByZXN1bHQuc3RhdHMsCiAgICAgIGVuZ2luZV9zdGF0ZTogcmVzdWx0LnN0YXRlLAogICAgICBzdGFydGVkX2F0' +
    'OiBzdGFydGVkQXQudG9JU09TdHJpbmcoKSwKICAgICAgZnVsbF90aW1lX2F0OiBmdWxsVGltZUF0LnRvSVNPU3RyaW5nKCksCiAg' +
    'ICAgIHBhdXNlZF91bnRpbDogbnVsbCwKICAgICAgcGF1c2Vfc3RhcnRlZF9hdDogbnVsbCwKICAgICAgcGF1c2VfbWludXRlOiBu' +
    'dWxsLAogICAgICByZWFkeToge30sCiAgICB9KQogICAgLmVxKCdpZCcsIG0uaWQpCiAgICAuZXEoJ3N0YXR1cycsICdsaXZlJykK' +
    'CiAgaWYgKGVycm9yKSB0aHJvdyBuZXcgRXJyb3IoYENvdWxkIG5vdCByZXN1bWUgdGhlIG1hdGNoOiAke2Vycm9yLm1lc3NhZ2V9' +
    'YCkKfQoKY29uc3QgaXNHb2FsID0gKGU6IE1hdGNoRXZlbnQpID0+CiAgZS50eXBlID09PSAnZ29hbCcgfHwgZS50eXBlID09PSAn' +
    'b3duX2dvYWwnIHx8IGUudHlwZSA9PT0gJ3BlbmFsdHlfZ29hbCcKCi8qKgogKiBIb3cgbG9uZyB0aGUgZmlyc3QgaGFsZidzIHN0' +
    'b3BwYWdlIHdhcywgd29ya2VkIG91dCBmcm9tIHdoYXQgaGFzIGFscmVhZHkKICogaGFwcGVuZWQgKGNoYXQgNDApLgogKgogKiBU' +
    'aGlzIHVzZWQgdG8gZmFsbCBiYWNrIHRvIHplcm8gd2hlbiBhIG1hdGNoIGhhZCBubyBlbmdpbmVfc3RhdGUsIGFuZCB6ZXJvIGlz' +
    'CiAqIGEgZ3Vlc3MgcmF0aGVyIHRoYW4gYSBmYWN0LiBJZiBhIG1hdGNoIGlzIHBhdXNlZCBEVVJJTkcgZmlyc3QtaGFsZiBzdG9w' +
    'cGFnZQogKiAtLSBtaW51dGVzIDQ2IHRvIDQ5IC0tIHRoZSByZXN1bWVkIGhhbGYgdGhlbiBwaWNrcyBpdHMgb3duIGhhbGYtdGlt' +
    'ZSBtaW51dGUKICogYW5kIGNhbiBwdXQgdGhlIHdoaXN0bGUgQkVGT1JFIG1vbWVudHMgdGhlIG1hbmFnZXIgaGFzIGFscmVhZHkg' +
    'YmVlbiBzaG93bi4KICoKICogTWVhc3VyZWQgb3ZlciA2LDAwMCByZXN1bWVkIG1hdGNoZXM6IDEzIGNhbWUgb3V0IHdpdGggdGhl' +
    'IGhhbGYtdGltZSB3aGlzdGxlCiAqIG91dCBvZiBvcmRlciB3aGVuIHRoZSBzdG9wcGFnZSB3YXMgbm90IGNhcnJpZWQgYWNyb3Nz' +
    'LCBhbmQgMCB3aGVuIGl0IHdhcy4KICogRXZlcnkgc2luZ2xlIG9uZSB3YXMgdGhlIHNhbWUgc2hhcGUgLS0gaGFsZiB0aW1lIGF0' +
    'IDQ2IGFmdGVyIGV2ZW50cyBhdCA0NwogKiBhbmQgNDguCiAqCiAqIFRoZSBoYWxmLXRpbWUgZXZlbnQgc2F5cyBleGFjdGx5IHdo' +
    'YXQgdGhlIHN0b3BwYWdlIHdhcy4gRmFpbGluZyB0aGF0LCBhbnkKICogbW9tZW50IHBhc3QgNDUgdGhhdCBoYXMgYmVlbiBzaG93' +
    'biBpcyBpdHNlbGYgcHJvb2YgdGhlIGhhbGYgcmFuIHRoYXQgbG9uZy4KICovCmZ1bmN0aW9uIHN0b3BwYWdlRnJvbUV2ZW50cyhl' +
    'dmVudHM6IE1hdGNoRXZlbnRbXSk6IG51bWJlciB7CiAgY29uc3Qgd2hpc3RsZSA9IGV2ZW50cy5maW5kKChlKSA9PiBlLnR5cGUg' +
    'PT09ICdoYWxmX3RpbWUnKQogIGlmICh3aGlzdGxlKSByZXR1cm4gTWF0aC5tYXgoMCwgTnVtYmVyKHdoaXN0bGUubWludXRlKSAt' +
    'IDQ1KQoKICBjb25zdCBsYXRlc3QgPSBldmVudHMucmVkdWNlKChuLCBlKSA9PiBNYXRoLm1heChuLCBOdW1iZXIoZS5taW51dGUp' +
    'IHx8IDApLCAwKQogIHJldHVybiBsYXRlc3QgPiA0NSA/IGxhdGVzdCAtIDQ1IDogMAp9Cgpjb25zdCBlbXB0eVN0YXRzID0gKCkg' +
    'PT4gKHsKICBob21lOiB7IHNob3RzOiAwLCBzaG90c09uVGFyZ2V0OiAwLCBwb3NzZXNzaW9uOiA1MCwgZm91bHM6IDAsIHllbGxv' +
    'd0NhcmRzOiAwLCByZWRDYXJkczogMCwgY29ybmVyczogMCB9LAogIGF3YXk6IHsgc2hvdHM6IDAsIHNob3RzT25UYXJnZXQ6IDAs' +
    'IHBvc3Nlc3Npb246IDUwLCBmb3VsczogMCwgeWVsbG93Q2FyZHM6IDAsIHJlZENhcmRzOiAwLCBjb3JuZXJzOiAwIH0sCn0pCg==';

if (!fs.existsSync(TARGET)) {
  console.log('Could not find ' + TARGET);
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

const current = fs.readFileSync(TARGET, 'utf8');

if (current.indexOf(NEW_MARKER) !== -1) {
  console.log('This change is already in place.');
  console.log('Nothing was changed.');
  process.exit(0);
}

if (current.indexOf(OLD_MARKER) === -1) {
  console.log('Did not find the expected code in ' + TARGET + '.');
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

fs.writeFileSync(TARGET, Buffer.from(CONTENT_B64, 'base64').toString('utf8'));
console.log('Updated ' + TARGET);
console.log('Done.');
