import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import ts from "typescript";

// Chạy logic TypeScript bằng test runner có sẵn của Node, không thêm thư viện test.
const compiled = mkdtempSync(join(tmpdir(), "sentineliot-severity-"));
after(() => rmSync(compiled, { recursive: true, force: true }));
for (const name of ["format", "severity"]) {
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  writeFileSync(join(compiled, `${name}.js`), outputText);
}
const { severityForApartment, severityFromIncident } = createRequire(import.meta.url)(join(compiled, "severity.js"));
const { deadlineStatus } = createRequire(import.meta.url)(join(compiled, "format.js"));

test("hạn duyệt đếm ngược và hiển thị quá hạn", () => {
  const now = Date.parse("2026-12-14T00:00:00Z");
  assert.equal(deadlineStatus("2026-12-14T00:01:05Z", false, now), "Còn 1 phút 5 giây để duyệt");
  assert.match(deadlineStatus("2026-12-14T00:00:00Z", false, now), /Đã quá hạn/);
  assert.match(deadlineStatus(null, true, now), /Đã quá hạn/);
  assert.equal(deadlineStatus(null, false, now), null);
});

const columns = ["nhiet_do_C", "khoi_ppm", "gas_pct_lel", "muc_nuoc_cm"];
const levels = (level) => Object.fromEntries(columns.map((column) => [column, level]));
const incident = {
  can_ho: "1",
  muc_do: "khan_cap",
  trang_thai: "cho_phe_duyet",
  bang_chung: [{ thoi_gian: new Date(Date.now() - 60_000).toISOString() }],
};
function reading(level) {
  return {
    can_ho: "1",
    thoi_gian: new Date().toISOString(),
    nhiet_do: 28, khoi: 6, gas: 0.5, nuoc: 0.2,
    ket_qua_rule: {
      muc_rule: level,
      muc_tung_cam_bien: levels(level),
      muc_threshold_tung_cam_bien: levels(level),
      muc_speed_tung_cam_bien: levels(0),
    },
  };
}

test("số đo mới An toàn không bị sự cố Khẩn cấp đang chờ ghi đè", () => {
  assert.equal(severityForApartment(incident, reading(0)).key, "an_toan");
  assert.equal(severityFromIncident(incident).key, "khan_cap");
  assert.equal(incident.trang_thai, "cho_phe_duyet");
});

for (const [level, expected] of [[1, "thap"], [2, "trung_binh"], [3, "cao"], [4, "khan_cap"]]) {
  test(`trạng thái hiện tại lấy mức ${expected} do backend trả về`, () => {
    assert.equal(severityForApartment(incident, reading(level)).key, expected);
  });
}

test("số đo Khẩn cấp vẫn cảnh báo khi sự cố cũ chỉ ở mức Cao", () => {
  assert.equal(severityForApartment({ ...incident, muc_do: "cao" }, reading(4)).key, "khan_cap");
});

test("không suy ra An toàn khi chỉ có giá trị bình thường mà chưa có nhãn", () => {
  const row = { ...reading(0), ket_qua_rule: null };
  assert.equal(severityForApartment(incident, row).key, "khan_cap");
  assert.equal(severityForApartment(null, row).key, "khong_du_du_lieu");
});

test("muc_rule An toàn vẫn An toàn khi một cảm biến chưa đủ cửa sổ T3", () => {
  const row = reading(0);
  row.ket_qua_rule.du_du_lieu_tung_cam_bien = { gas_pct_lel: false };
  assert.equal(severityForApartment(incident, row).key, "an_toan");
  assert.equal(severityForApartment(null, row).key, "an_toan");
});

test("số đo quá 30 giây không hạ mức sự cố chưa xử lý", () => {
  const row = { ...reading(0), thoi_gian: new Date(Date.now() - 31_000).toISOString() };
  assert.equal(severityForApartment(incident, row).key, "khan_cap");
  assert.equal(severityForApartment(null, row).key, "khong_du_du_lieu");
});

test("giữ cảnh báo cuối khi mất tín hiệu và không có sự cố", () => {
  const row = { ...reading(4), thoi_gian: new Date(Date.now() - 60_000).toISOString() };
  assert.equal(severityForApartment(null, row).key, "khan_cap");
  assert.equal(severityForApartment({ ...incident, muc_do: "cao" }, row).key, "khan_cap");
  assert.equal(severityForApartment(incident, { ...row, ket_qua_rule: null }).key, "khan_cap");
});

test("không có số đo vẫn giữ mức sự cố, không có cả hai thì Thiếu dữ liệu", () => {
  assert.equal(severityForApartment(incident, null).key, "khan_cap");
  assert.equal(severityForApartment(null, null).key, "khong_du_du_lieu");
});
