/**
 * ระบบเช็คสินค้าตามบิล (Bill Check Scanner) — TM Unitrade
 * VERSION ต้องตรงกับ APP_VERSION ใน Index.html (เพิ่มทุกครั้งที่แก้ไข)
 *
 * วิธีเก็บข้อมูล: "แบบรายครั้ง" — อัพโหลดใหม่ = ลบข้อมูลเก่าทั้งหมดทันที
 * ชีตที่ใช้:
 *   BillCheck  : รายการสินค้าตามบิล (เฉพาะร้าน + วันที่บิลที่เลือก)
 *   Meta       : ข้อมูลรอบอัพโหลด (รหัสร้าน, วันที่บิล, เวลาอัพ, uploadId)
 */
var VERSION = 'v1.3.0';
var SHEET_DATA = 'BillCheck';
var SHEET_META = 'Meta';
var HEADERS = ['ชุดที่', 'เลขที่บิล', 'รายการที่', 'รหัสสินค้า', 'บาร์-ลัง', 'บาร์-แพ็ค', 'บาร์-ชิ้น',
  'รายการสินค้า', 'Pack size', 'ขาย-หีบ', 'ขาย-ชิ้น', 'ชิ้น(รวม)', 'เช็คแล้ว', 'เวลาเช็ค'];
var COL_CHECK = 13; // คอลัมน์ "เช็คแล้ว" (1-based)

/* ================== API สำหรับหน้าเว็บบน GitHub Pages ==================
 * GET  ?action=getData            → ข้อมูลรอบปัจจุบัน
 * POST body (text/plain JSON)     → { action:'uploadData'|'setChecked'|'resetChecks', ... }
 * ส่งเป็น text/plain เพื่อไม่ให้เบราว์เซอร์ทำ CORS preflight (Apps Script ไม่รองรับ OPTIONS)
 *
 * PIN อัพโหลด (ไม่บังคับ): Project Settings → Script properties → เพิ่ม UPLOAD_PIN = 1234
 * ถ้าตั้งไว้ การอัพโหลดและล้างสถานะเช็คต้องใส่ PIN ให้ถูก (กันคนที่มีลิงก์มาลบข้อมูล)
 */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || 'getData';
  try {
    if (action === 'getData') return json_(getData());
    if (action === 'getMeta') return json_({ version: VERSION, meta: readMeta_() }); // เบามาก ใช้ตรวจว่ามีรอบใหม่ไหม
    if (action === 'ping') return json_({ ok: true, version: VERSION });
    return json_({ error: 'unknown action' });
  } catch (err) {
    return json_({ error: String(err.message || err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (body.action) {
      case 'uploadData':
        checkPin_(body.pin);
        return json_(uploadData(body.payload));
      case 'setCheckedBatch':
        return json_(setCheckedBatch(body.uploadId, body.items));
      case 'setChecked':
        return json_(setChecked(body.uploadId, body.rowIndex, body.bill, body.line, body.checked));
      case 'resetChecks':
        checkPin_(body.pin);
        return json_(resetChecks(body.uploadId));
      default:
        return json_({ error: 'unknown action' });
    }
  } catch (err) {
    return json_({ error: String(err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkPin_(pin) {
  var need = PropertiesService.getScriptProperties().getProperty('UPLOAD_PIN');
  if (need && String(pin || '') !== String(need)) throw new Error('PIN ไม่ถูกต้อง');
}

/** รันครั้งแรกจากหน้า Editor เพื่ออนุญาตสิทธิ์ และสร้างชีต */
function setup() {
  getSheet_(SHEET_DATA); getSheet_(SHEET_META);
  Logger.log('พร้อมใช้งาน: ' + getSS_().getUrl());
}

/** ใช้สเปรดชีตที่ผูกสคริปต์อยู่ ถ้าเป็นสคริปต์เดี่ยวจะสร้างไฟล์ใหม่ให้อัตโนมัติ */
function getSS_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (ss) return ss;
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SS_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  ss = SpreadsheetApp.create('BillCheck-Data (ระบบเช็คสินค้าตามบิล)');
  props.setProperty('SS_ID', ss.getId());
  return ss;
}

function getSheet_(name) {
  var ss = getSS_();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function readMeta_() {
  var sh = getSheet_(SHEET_META);
  if (sh.getLastRow() < 2) return null;
  var v = sh.getRange(2, 1, 1, 6).getDisplayValues()[0];
  if (!v[0]) return null;
  return { storeCode: v[0], storeName: v[1], billDate: v[2], uploadedAt: v[3], uploadId: v[4], billCount: Number(v[5]) || 0 };
}

/**
 * รับข้อมูลที่กรองแล้วจากหน้าเว็บ แล้วเขียนทับข้อมูลเดิมทั้งหมด
 * payload = { storeCode, storeName, billDate:'yyyy-MM-dd', rows:[[ชุดที่, เลขที่บิล, รายการที่, รหัสสินค้า, บาร์ลัง, บาร์แพ็ค, บาร์ชิ้น, ชื่อ, pack, หีบ, ชิ้น, ชิ้นรวม], ...] }
 */
function uploadData(payload) {
  if (!payload || !payload.storeCode || !payload.billDate) throw new Error('ต้องระบุรหัสร้านและวันที่บิล');
  if (!payload.rows || !payload.rows.length) throw new Error('ไม่พบรายการของร้านนี้ในวันที่บิลนี้');

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = getSheet_(SHEET_DATA);
    sh.clear();                                   // ลบข้อมูลเก่าทันที
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#dbeafe');

    var data = payload.rows.map(function (r) {
      return [Number(r[0]), String(r[1]), Number(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''),
        String(r[6] || ''), String(r[7] || ''), Number(r[8]) || 0, Number(r[9]) || 0, Number(r[10]) || 0, Number(r[11]) || 0, '', ''];
    });
    // ตั้งรูปแบบเป็นข้อความก่อนเขียน เพื่อไม่ให้บาร์โค้ด 13-14 หลักกลายเป็นตัวเลข/E+
    sh.getRange(2, 2, data.length, 7).setNumberFormat('@');
    sh.getRange(2, 1, data.length, HEADERS.length).setValues(data);
    sh.setFrozenRows(1);

    var bills = {};
    data.forEach(function (r) { bills[r[1]] = true; });
    var uploadId = Utilities.getUuid();
    var meta = getSheet_(SHEET_META);
    meta.clear();
    meta.getRange(1, 1, 2, 6).setNumberFormat('@').setValues([
      ['รหัสร้าน', 'ชื่อร้าน', 'วันที่บิล', 'อัพโหลดเมื่อ', 'uploadId', 'จำนวนบิล'],
      [String(payload.storeCode), String(payload.storeName || ''), String(payload.billDate),
        Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss'), uploadId, String(Object.keys(bills).length)]
    ]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return getData();
}

/** ส่งข้อมูลรอบปัจจุบันทั้งหมดให้หน้าเว็บ (หน้าเว็บค้นหาบาร์โค้ดเองในเครื่อง จึงสแกนได้ทันทีไม่ต้องรอเซิร์ฟเวอร์) */
function getData() {
  var meta = readMeta_();
  if (!meta) return { version: VERSION, meta: null, rows: [] };
  var sh = getSheet_(SHEET_DATA);
  var n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, HEADERS.length).getDisplayValues() : [];
  return { version: VERSION, meta: meta, rows: rows };
}

/**
 * บันทึกสถานะเช็ค (ใช้ร่วมกันได้หลายเครื่อง)
 * key = แถวในชีต (rowIndex 0-based ของ rows ที่ส่งไป) + ตรวจ uploadId กันกรณีมีคนอัพข้อมูลใหม่ระหว่างใช้งาน
 */
function setChecked(uploadId, rowIndex, bill, line, checked) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var meta = readMeta_();
    if (!meta || meta.uploadId !== uploadId) {
      return { ok: false, msg: 'ข้อมูลถูกอัพโหลดใหม่แล้ว กรุณากดรีเฟรช' };
    }
    var sh = getSheet_(SHEET_DATA);
    var r = Number(rowIndex) + 2;
    var cur = sh.getRange(r, 2, 1, 2).getDisplayValues()[0];
    if (cur[0] !== String(bill) || String(Number(cur[1])) !== String(Number(line))) {
      return { ok: false, msg: 'ตำแหน่งข้อมูลไม่ตรง กรุณากดรีเฟรช' };
    }
    var ts = checked ? Utilities.formatDate(new Date(), 'Asia/Bangkok', 'HH:mm:ss') : '';
    sh.getRange(r, COL_CHECK, 1, 2).setValues([[checked ? 'Y' : '', ts]]);
    return { ok: true, time: ts };
  } finally {
    lock.releaseLock();
  }
}

/**
 * บันทึกผลเช็คหลายรายการในครั้งเดียว (คิวที่สะสมจากมือถือ)
 * items = [{rowIndex, bill, line, checked, time}] — ใช้เวลาเช็คจากมือถือ (เช็คตอนออฟไลน์ก็ได้เวลาที่ถูก)
 */
function setCheckedBatch(uploadId, items) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var meta = readMeta_();
    if (!meta || meta.uploadId !== uploadId) return { ok: false, stale: true, msg: 'ข้อมูลถูกอัพโหลดใหม่แล้ว' };
    var sh = getSheet_(SHEET_DATA);
    var n = sh.getLastRow() - 1;
    if (n < 1) return { ok: false, stale: true };
    var keys = sh.getRange(2, 2, n, 2).getDisplayValues();       // เลขที่บิล, รายการที่
    var rng = sh.getRange(2, COL_CHECK, n, 2);
    var vals = rng.getValues();                                  // เช็คแล้ว, เวลาเช็ค
    var done = 0, skipped = 0;
    (items || []).forEach(function (it) {
      var i = Number(it.rowIndex);
      if (i < 0 || i >= n || keys[i][0] !== String(it.bill) || Number(keys[i][1]) !== Number(it.line)) { skipped++; return; }
      vals[i] = [it.checked ? 'Y' : '', it.checked ? String(it.time || '') : ''];
      done++;
    });
    rng.setValues(vals);                                         // เขียนครั้งเดียว เร็วกว่าเขียนทีละแถว
    return { ok: true, done: done, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

/** ล้างสถานะเช็คทั้งหมด (เริ่มเช็คใหม่ โดยไม่ต้องอัพไฟล์ใหม่) */
function resetChecks(uploadId) {
  var meta = readMeta_();
  if (!meta || meta.uploadId !== uploadId) return { ok: false, msg: 'ข้อมูลถูกอัพโหลดใหม่แล้ว กรุณากดรีเฟรช' };
  var sh = getSheet_(SHEET_DATA);
  var n = sh.getLastRow() - 1;
  if (n > 0) sh.getRange(2, COL_CHECK, n, 2).clearContent();
  return { ok: true };
}
