/*!
 * BarcodeScanner v1.1.0 — โมดูลสแกนบาร์โค้ด (TM Unitrade)
 * อ่านเฉพาะบาร์โค้ดสินค้า: EAN-13 / EAN-8 / UPC-A / UPC-E / ITF-14 (ไม่อ่าน QR, Code 39, Code 128)
 * ใช้ได้กับ: ปืนสแกน (USB/Bluetooth แบบพิมพ์เป็นคีย์บอร์ด) + กล้องมือถือ
 * ต้องโหลด html5-qrcode ก่อน (สำหรับกล้อง):
 *   <script src="https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js"></script>
 *
 * วิธีใช้:
 *   var sc = BarcodeScanner.init({
 *     input:  document.getElementById('scanInput'),   // ช่องรับปืนสแกน/พิมพ์
 *     camBtn: document.getElementById('camBtn'),      // ปุ่มเปิด/ปิดกล้อง (ไม่บังคับ)
 *     reader: document.getElementById('reader'),      // กล่องแสดงภาพกล้อง (ไม่บังคับ)
 *     onScan: function (code, source) { ... }         // source = 'gun' | 'keyboard' | 'camera'
 *   });
 *   var idx = BarcodeScanner.buildIndex(rows, [[4,'ลัง'],[5,'แพ็ค'],[6,'ชิ้น']]);
 *   var hits = BarcodeScanner.lookup(idx, code);      // → [{i: แถวที่, type:'ลัง'}, ...]
 *   BarcodeScanner.beep(true);                        // เสียง+สั่น: true=เจอ, false=ไม่เจอ
 */
(function (global) {
  'use strict';

  /* ---------- 1) ทำบาร์โค้ดให้อยู่รูปแบบเดียวกัน ----------
   * - ตัดทุกอย่างที่ไม่ใช่ตัวเลข (ช่องว่าง, ขีด, ตัวอักษรนำหน้าที่ปืนบางรุ่นใส่มา)
   * - ตัด 0 นำหน้า: กล้องบางรุ่นอ่าน EAN-13 เป็น UPC-A (มี/ไม่มี 0 นำหน้า) และ
   *   บาร์ลัง ITF-14 บางที่เก็บเป็น 13 หลัก → ตัด 0 ออกทั้งสองฝั่งจะจับคู่ได้เสมอ
   */
  function normalize(v) {
    return String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+/, '');
  }

  /* ---------- 2) ตรวจความถูกต้องของบาร์โค้ดสินค้า ----------
   * รับเฉพาะ GTIN: EAN-8 (8 หลัก), UPC-A (12), EAN-13 (13), ITF-14 (14)
   * - ตรวจเลขตัวท้าย (check digit) เพื่อทิ้งผลอ่านเพี้ยนจากภาพเบลอ
   * - ITF สำคัญที่สุด: ITF ไม่มีการตรวจในตัวถอดรหัส มักอ่านได้เศษ 6-10 หลักจากลวดลายกล่อง
   *   จึงบังคับต้องครบ 14 หลัก + check digit ถูก
   * - UPC-E (8 หลัก) ใช้สูตรตรวจของ UPC-A ที่ขยายแล้ว → ตัวถอดรหัสตรวจให้แล้ว จึงผ่านเลย
   */
  function gtinCheck(s) {
    var sum = 0;
    for (var i = s.length - 2, w = 3; i >= 0; i--, w = (w === 3 ? 1 : 3)) sum += Number(s[i]) * w;
    return (10 - (sum % 10)) % 10 === Number(s[s.length - 1]);
  }
  function isValidGtin(code, format) {
    var s = String(code || '').trim();
    if (!/^\d+$/.test(s)) return false;
    format = String(format || '').toUpperCase();
    if (format === 'UPC_E') return s.length === 8 || s.length === 6;
    if (format === 'ITF') return s.length === 14 && gtinCheck(s);
    if (format === 'EAN_8') return s.length === 8 && gtinCheck(s);
    if (format === 'UPC_A') return s.length === 12 && gtinCheck(s);
    if (format === 'EAN_13') return s.length === 13 && gtinCheck(s);
    return [8, 12, 13, 14].indexOf(s.length) >= 0 && gtinCheck(s); // ไม่ทราบชนิด → ตรวจตามความยาว
  }

  /* ---------- 3) สร้างดัชนี บาร์โค้ด → แถว (ค้นหาเร็ว O(1)) ----------
   * rows    : array ของแถวข้อมูล
   * columns : [[ตำแหน่งคอลัมน์, 'ชื่อประเภท'], ...] เช่น [[4,'ลัง'],[5,'แพ็ค'],[6,'ชิ้น']]
   */
  function buildIndex(rows, columns) {
    var idx = {};
    (rows || []).forEach(function (r, i) {
      columns.forEach(function (c) {
        var k = normalize(r[c[0]]);
        if (k) (idx[k] = idx[k] || []).push({ i: i, type: c[1] });
      });
    });
    return idx;
  }

  function lookup(idx, code) {
    return (idx[normalize(code)] || []).slice();
  }

  /* ---------- 4) เสียง + สั่น ---------- */
  var audioCtx = null;
  function beep(ok) {
    try {
      audioCtx = audioCtx || new (global.AudioContext || global.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = ok ? 'sine' : 'square';
      o.frequency.value = ok ? 1200 : 220;
      g.gain.value = 0.15;
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + (ok ? 0.12 : 0.45));
    } catch (e) {}
    if (navigator.vibrate) navigator.vibrate(ok ? 60 : [150, 80, 150]);
  }

  /** ชนิดบาร์โค้ดที่อ่าน — เฉพาะบาร์โค้ดสินค้า */
  function PRODUCT_FORMATS() {
    var F = Html5QrcodeSupportedFormats;
    return [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF];
  }

  /* ---------- 5) ตัวสแกนหลัก ---------- */
  function init(opt) {
    opt = opt || {};
    var input = opt.input, camBtn = opt.camBtn, reader = opt.reader;
    var onScan = opt.onScan || function () {};
    var dupMs = opt.duplicateMs || 2500;   // กันกล้องอ่านบาร์เดิมซ้ำรัว ๆ
    var gunMaxGap = opt.gunMaxGapMs || 35; // ปืนสแกนพิมพ์เร็วมาก (<35ms/ตัว) ใช้แยกปืนกับคนพิมพ์
    var last = { code: '', t: 0 };
    var cam = null, camOn = false;
    var keyTimes = [];

    function emit(code, source) {
      code = String(code || '').trim();
      if (!code) return;
      var now = Date.now();
      if (source === 'camera' && code === last.code && now - last.t < dupMs) return;
      last = { code: code, t: now };
      onScan(code, source);
    }

    /* 5.1 ปืนสแกน / พิมพ์เอง
     * ปืนสแกนทำงานเหมือนคีย์บอร์ด: พิมพ์ตัวเลขเร็ว ๆ แล้วกด Enter ให้เอง
     * จับเวลาระหว่างตัวอักษร เพื่อบอกว่าเป็นปืน (gun) หรือคนพิมพ์ (keyboard)
     */
    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          var gaps = [];
          for (var i = 1; i < keyTimes.length; i++) gaps.push(keyTimes[i] - keyTimes[i - 1]);
          var isGun = gaps.length >= 5 && gaps.every(function (g) { return g < gunMaxGap; });
          var v = input.value;
          input.value = ''; keyTimes = [];
          emit(v, isGun ? 'gun' : 'keyboard');
        } else if (e.key && e.key.length === 1) {
          keyTimes.push(Date.now());
        }
      });
      // คลิกที่ว่างแล้วให้กลับมาโฟกัสช่องสแกน (ยิงปืนต่อได้ไม่ต้องแตะจอ)
      if (opt.keepFocus !== false) {
        document.addEventListener('click', function (e) {
          var tag = (e.target.tagName || '').toLowerCase();
          if (['input', 'select', 'textarea', 'button', 'a', 'label'].indexOf(tag) < 0 && !camOn) input.focus();
        });
      }
    }

    /* 5.2 กล้องมือถือ
     * - ใช้ html5-qrcode และเปิด BarcodeDetector ของเครื่อง (Android Chrome) ถ้ามี → อ่านเร็วกว่ามาก
     * - อ่านเฉพาะ 5 ชนิดของบาร์โค้ดสินค้า ตัวถอดรหัสจึงลองน้อยแบบลง → เร็วขึ้น อ่านผิดน้อยลง
     * - กรอบสแกนแนวนอน (บาร์โค้ด 1 มิติยาว) + ตรวจ check digit ก่อนรับค่า
     */
    function startCam() {
      if (typeof Html5Qrcode === 'undefined') { alert('โหลดตัวสแกนกล้องไม่สำเร็จ (ตรวจอินเทอร์เน็ต)'); return Promise.resolve(); }
      if (!reader) return Promise.resolve();
      reader.style.display = 'block';
      cam = new Html5Qrcode(reader.id, {
        formatsToSupport: PRODUCT_FORMATS(),
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false
      });
      return cam.start(
        { facingMode: 'environment' },
        {
          fps: 15,
          qrbox: function (w, h) { var bw = Math.floor(w * 0.85); return { width: bw, height: Math.max(80, Math.floor(bw * 0.4)) }; },
          aspectRatio: 1.333
        },
        function (code, result) {
          var fmt = result && result.result && result.result.format ? result.result.format.formatName : '';
          if (isValidGtin(code, fmt)) emit(code, 'camera');
        },
        function () {}
      ).then(function () {
        camOn = true;
        if (camBtn) camBtn.textContent = '⏹';
        // ปุ่มไฟฉาย (ถ้าเครื่องรองรับ)
        try {
          var caps = cam.getRunningTrackCameraCapabilities();
          if (caps && caps.torchFeature && caps.torchFeature().isSupported() && opt.torchBtn) {
            opt.torchBtn.style.display = '';
            var on = false;
            opt.torchBtn.onclick = function () { on = !on; caps.torchFeature().apply(on); };
          }
        } catch (e) {}
      }).catch(function (e) {
        alert('เปิดกล้องไม่ได้: ' + e + '\n- อนุญาตสิทธิ์กล้องในเบราว์เซอร์\n- เปิดผ่าน Chrome/Safari (ไม่ใช่ในแอป LINE)\n- ต้องเป็นลิงก์ https');
        stopCam();
      });
    }

    function stopCam() {
      if (opt.torchBtn) opt.torchBtn.style.display = 'none';
      if (!cam) { if (reader) reader.style.display = 'none'; camOn = false; return Promise.resolve(); }
      var c = cam; cam = null; camOn = false;
      return c.stop().catch(function () {}).then(function () {
        try { c.clear(); } catch (e) {}
        if (reader) reader.style.display = 'none';
        if (camBtn) camBtn.textContent = '📷';
        if (input) input.focus();
      });
    }

    if (camBtn) camBtn.addEventListener('click', function () { camOn || cam ? stopCam() : startCam(); });
    // ออกจากหน้า/สลับแอป → ปิดกล้องเพื่อประหยัดแบต
    document.addEventListener('visibilitychange', function () { if (document.hidden && cam) stopCam(); });
    if (opt.torchBtn) opt.torchBtn.style.display = 'none';
    if (input) input.focus();

    return {
      startCamera: startCam,
      stopCamera: stopCam,
      isCameraOn: function () { return camOn; },
      scan: function (code) { emit(code, 'manual'); } // เรียกสแกนจากโค้ดได้
    };
  }

  global.BarcodeScanner = {
    version: 'v1.1.0',
    init: init,
    normalize: normalize,
    isValidGtin: isValidGtin,
    buildIndex: buildIndex,
    lookup: lookup,
    beep: beep
  };
})(window);
