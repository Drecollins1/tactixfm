// install-migration-020.js
//   node install-migration-020.js
//
// Records migration 020, already run in Supabase: managers.id now has a
// foreign key to auth.users, with ON DELETE CASCADE.
//
// Adds 1 file.

const fs = require('fs')
const path = require('path')
const NEW_FILES = [
{
"path": "supabase/migrations/020_managers_need_a_login.sql",
"b64": "LS0gMDIwX21hbmFnZXJzX25lZWRfYV9sb2dpbi5zcWwKLS0KLS0gQ2x1YiBFbXBpcmU6IGEgbWFuYWdlciBtdXN0IGhhdmUgYSBsb2dpbiAoY2hhdCA0MCkuCi0tIFJ1biBpbiB0aGUgU3VwYWJhc2UgU1FMIEVkaXRvciBvbiAxNSBTZXB0ZW1iZXIgMjAyNi4KLS0gVGhpcyBmaWxlIGlzIGEgUkVDT1JEIG9mIHdoYXQgaXMgaW4gdGhlIGRhdGFiYXNlLgotLQotLSBtYW5hZ2Vycy5pZCBoYXMgYWx3YXlzIGhlbGQgYW4gYXV0aC51c2VycyBpZCwgYnV0IG5vdGhpbmcgZW5mb3JjZWQgaXQuIFRoZQotLSByZXN1bHQgd2FzIGEgcm93IGNhbGxlZCAiUmVhbCBUZXN0IE1hbmFnZXIiIHNpdHRpbmcgaW4gdGhlIGRhdGFiYXNlIHNpbmNlCi0tIDggU2VwdGVtYmVyIHdpdGggMTAwLDAwMCBjb2lucywgbm8gY2x1YiBhbmQgbm8gd2F5IHRvIGxvZyBpbiAtLSBkZWxldGVkIGJ5Ci0tIGhhbmQgdGhpcyBtb3JuaW5nLiBTaWdudXAgYWxzbyBkZWxldGVzIHRoZSBhdXRoIHVzZXIgd2hlbiBzb21ldGhpbmcgZ29lcwotLSB3cm9uZyBwYXJ0d2F5IHRocm91Z2gsIHdoaWNoIHVzZWQgdG8gbGVhdmUgdGhlIG1hbmFnZXIgcm93IGJlaGluZC4KLS0KLS0gT04gREVMRVRFIENBU0NBREUgaXMgZGVsaWJlcmF0ZTogaXQgaXMgd2hhdCBtYWtlcyB0aGF0IHJvbGxiYWNrIGNsZWFuIHVwCi0tIGJvdGggaGFsdmVzIHJhdGhlciB0aGFuIGhhbGYgb2YgaXRzZWxmLgotLQotLSBDaGVja2VkIGZpcnN0OiBubyBtYW5hZ2VyIHdhcyB3aXRob3V0IGEgbG9naW4uIFRlc3RlZCBvbiBhIGxvY2FsIFBvc3RncmVzIC0tCi0tIGEgbWFuYWdlciByb3cgd2l0aCBubyBsb2dpbiBpcyByZWZ1c2VkLCBhbmQgZGVsZXRpbmcgYSBsb2dpbiB0YWtlcyB0aGUKLS0gbWFuYWdlciB3aXRoIGl0LgotLQotLSBTVElMTCBPUEVOLCBkZWxpYmVyYXRlbHkgbm90IGRlY2lkZWQgaGVyZTogZGVsZXRpbmcgYSBtYW5hZ2VyIGxlYXZlcyBoaXMKLS0gQ0xVQiB3aXRoIGNsYWltZWRfYnkgcG9pbnRpbmcgYXQgc29tZWJvZHkgd2hvIG5vIGxvbmdlciBleGlzdHMuIFdoZXRoZXIgdGhhdAotLSBjbHViIHNob3VsZCBiZSBmcmVlZCBmb3IgdGhlIG5leHQgc2lnbnVwIG9yIGRlbGV0ZWQgd2l0aCBoaW0gaXMgYSBkZXNpZ24KLS0gcXVlc3Rpb24sIG5vdCBhIGNvbnN0cmFpbnQuCgphbHRlciB0YWJsZSBwdWJsaWMubWFuYWdlcnMKICBhZGQgY29uc3RyYWludCBtYW5hZ2Vyc19pZF9ma2V5CiAgZm9yZWlnbiBrZXkgKGlkKSByZWZlcmVuY2VzIGF1dGgudXNlcnMgKGlkKSBvbiBkZWxldGUgY2FzY2FkZTsK"
}
]
for (const f of NEW_FILES) {
  if (fs.existsSync(f.path)) {
    console.log('STOPPED. Already exists: ' + f.path)
    process.exit(1)
  }
}
for (const f of NEW_FILES) {
  fs.mkdirSync(path.dirname(f.path), { recursive: true })
  fs.writeFileSync(f.path, Buffer.from(f.b64, 'base64').toString('utf8'))
  console.log('updated  ' + f.path)
}
console.log('DONE. ' + NEW_FILES.length + ' file added.')
