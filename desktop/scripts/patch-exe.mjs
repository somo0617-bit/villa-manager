/* 빌라매니저.exe 리소스 패치 (순수 JS — wine 불필요)
   · 아이콘을 전용 파란 집 아이콘(icon.ico)으로 교체
   · 버전 정보(제품명·회사명·설명·저작권) 설정
   사용법: node scripts/patch-exe.mjs <exe경로> */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as PELibrary from 'pe-library';
import * as ResEdit from 'resedit';

const here = path.dirname(fileURLToPath(import.meta.url));
const exePath = path.resolve(process.argv[2] || '');
if (!exePath || !fs.existsSync(exePath)) {
  console.error('exe 경로가 없습니다:', process.argv[2]);
  process.exit(1);
}
const icoPath = path.join(here, '..', 'build', 'icon.ico');
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

const buf = fs.readFileSync(exePath);
const exe = PELibrary.NtExecutable.from(buf, { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(exe);

/* 1) 아이콘 교체 */
const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
const iconGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
console.log('icon groups:', iconGroups.map((g) => g.id + '/' + g.lang).join(', '));
for (const g of iconGroups) {
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    g.id,
    g.lang,
    iconFile.icons.map((item) => item.data)
  );
}

/* 2) 버전 정보 */
const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
console.log('version info entries:', viList.length);
if (viList.length) {
  const vi = viList[0];
  const ver = String(pkg.version || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const langs = vi.getAllLanguagesForStringValues ? vi.getAllLanguagesForStringValues() : [{ lang: 1033, codepage: 1200 }];
  vi.setFileVersion(ver[0], ver[1], ver[2], ver[3] || 0, 1033);
  vi.setProductVersion(ver[0], ver[1], ver[2], ver[3] || 0, 1033);
  for (const l of langs) {
    const lang = l.lang || 1033;
    const codepage = l.codepage || 1200;
    vi.setStringValues({ lang, codepage }, {
      FileDescription: '빌라매니저 — 다가구 주택관리 솔루션',
      ProductName: '빌라매니저',
      CompanyName: '주식회사 지우다',
      LegalCopyright: '© 2026 주식회사 지우다',
      OriginalFilename: path.basename(exePath),
      InternalName: 'VillaManager',
      FileVersion: pkg.version,
      ProductVersion: pkg.version
    });
  }
  vi.outputToResourceEntries(res.entries);
}

res.outputResource(exe);
const out = Buffer.from(exe.generate());
const tmp = exePath + '.patched';
fs.writeFileSync(tmp, out);
fs.renameSync(tmp, exePath);
console.log('patched:', exePath, out.length, 'bytes');
