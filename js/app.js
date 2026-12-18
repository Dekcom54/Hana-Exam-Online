/**
 * ============================================================================
 * HANA EXAM ONLINE - MAIN APPLICATION LOGIC (js/app.js)
 * ============================================================================
 * รองรับ:
 * 1. หน้า Launch (Start Exam/Quiz, Team Challenge, Exit Ticket, Quick Question MC/TF/SA)
 * 2. หน้า Library + ปุ่ม Add Exam/Quiz ครบทั้ง 5 ฟังก์ชัน:
 *    - Generate Questions with AI (Prompt + แนบไฟล์ Word/PDF/Excel)
 *    - Copy-Paste Questions
 *    - Extract Questions from Document (.docx, .pdf, .xlsx, .txt)
 *    - Import Questions from Code or Excel Template (พร้อมดาวน์โหลดแม่แบบ Excel)
 *    - Blank Quiz
 * 3. หน้า Rooms: สร้างชื่อห้องสอบใหม่เพิ่มได้ไม่จำกัด สลับใช้งานได้ทันที และซิงค์ลง Google Sheets
 * 4. หน้า Live Results แบบ Real-time (Show Names, Show Responses, Show Results,
 *    Pause, Finish Activity, Invite Examinees, แถบสีเขียว/แดง และ Class Total %)
 * 5. หน้าทำข้อสอบผ่านมือถือของผู้เข้าสอบ:
 *    - รองรับ Cross-Device 100% ทั้งการดึงชุดข้อสอบสดจาก Google Sheets ตามรหัสห้อง (`getSessionByRoom`)
 *    - และฝังชุดข้อสอบที่บีบอัด (LZString) ลงในลิงก์เชิญ (`?mode=student&room=...&exam=...`)
 *      ทำให้มือถือเข้าถึงชุดข้อสอบที่ผู้คุมสอบสร้างและเปิดสอบได้ตรงชุด 100% ทันที!
 */

const STORAGE_KEY = 'HANA_EXAM_APP_STATE_V2';
const PREV_STORAGE_KEY = 'HANA_EXAM_APP_STATE_V1';
const LEGACY_STORAGE_KEY = 'SOCRATIVE_APP_STATE_V1';
const SETTINGS_KEY = 'HANA_EXAM_APP_SETTINGS_V2';
const LEGACY_SETTINGS_KEY = 'HANA_EXAM_APP_SETTINGS_V1';
const TAB_ROOM_STORAGE_KEY = 'HANA_TAB_ROOM_CODE_V1';

function getTabRoomCode() {
  try {
    const tabRoom = sessionStorage.getItem(TAB_ROOM_STORAGE_KEY);
    if (tabRoom && tabRoom.trim()) return tabRoom.trim().toUpperCase();
  } catch (e) {}
  return String(appSettings.roomCode || 'THANAT01').trim().toUpperCase();
}

function setTabRoomCode(code, persistGlobal = true) {
  const clean = String(code || 'THANAT01').trim().toUpperCase();
  if (!clean) return;
  appSettings.roomCode = clean;
  try {
    sessionStorage.setItem(TAB_ROOM_STORAGE_KEY, clean);
  } catch (e) {}
  if (persistGlobal) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
    } catch (e) {}
  }
}

function getChoiceLetter(idx) {
  const safeIdx = Math.max(0, Math.min(25, Number(idx) || 0));
  return String.fromCharCode(65 + safeIdx);
}

function stripChoicePrefix(optText) {
  return String(optText || '').replace(/^[A-Zก-ฮ][\.\)]\s*/i, '');
}

function isDefaultPlaceholderOptionText(optText) {
  const clean = stripChoicePrefix(optText).trim();
  return /^ตัวเลือก(?:ที่)?\s*\d*$/i.test(clean);
}

// ตั้งค่า PDF.js worker
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// ช่องทางสื่อสาร Real-time ระหว่างแท็บผู้คุมสอบและแท็บผู้เข้าสอบ
const liveChannel = ('BroadcastChannel' in window) ? new BroadcastChannel('hana_exam_realtime_channel') : null;

const DEFAULT_SUPABASE_URL = 'https://jeiplucibqyhnfqijbba.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_5cNjoZBHv0U59NCF8AtlLA_HOKTGlKT';
const SUPABASE_IMAGE_BUCKET = 'exam-images';

const DEFAULT_GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbzSEMEiZ33E0FEhCmQmgsxueaTijfJNXDG_R_B54ix59EBRBN0TcSa3VfWSM1LbrCkE/exec';
const OLD_GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycby3V0oPb2vz7qu2b-RXjCqjMYtdEiySGYcnDmh375IbJBfjS8DTJQ-4z0hOSO0gXL1B/exec';
const DRIVE_IMAGES_ROOT_FOLDER_ID = '1SMXkHtdsCvcNCMTfosakUcf7xnEMJdBE';
const DRIVE_IMAGES_ROOT_FOLDER_URL = 'https://drive.google.com/drive/folders/1SMXkHtdsCvcNCMTfosakUcf7xnEMJdBE';

// Cache รูปภาพแบบ Data URL ชั่วคราวในเครื่องเพื่อช่วยให้ Export PDF ไม่ติด CORS
const localImageDataUrlCache = {};

let appSettings = {
  supabaseUrl: DEFAULT_SUPABASE_URL,
  supabaseKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
  sheetDocUrl: 'https://docs.google.com/spreadsheets/d/1vPV2GXeJLxlCXrMkbHUSVWUZyLSDT4SnjjhxOEIALGQ/edit',
  gasWebAppUrl: DEFAULT_GAS_WEB_APP_URL,
  driveFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID,
  geminiApiKey: '',
  roomCode: 'THANAT01'
};

let cachedSupabaseClient = null;
let cachedSupabaseClientSig = '';

function isSupabaseConfigured() {
  return Boolean(
    window.supabase &&
    typeof window.supabase.createClient === 'function' &&
    appSettings.supabaseUrl &&
    appSettings.supabaseKey
  );
}

function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  const url = String(appSettings.supabaseUrl).trim().replace(/\/+$/, '');
  const key = String(appSettings.supabaseKey).trim();
  const sig = `${url}::${key}`;
  if (!cachedSupabaseClient || cachedSupabaseClientSig !== sig) {
    cachedSupabaseClient = window.supabase.createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { params: { eventsPerSecond: 40 } }
    });
    cachedSupabaseClientSig = sig;
  }
  return cachedSupabaseClient;
}

function getDefaultRooms() {
  const now = '2026-11-17T08:00:00.000Z';
  return [
    {
      code: 'THANAT01',
      name: 'แบบวัดผลการปฐมนิเทศพนักงานรายวัน',
      department: 'new employee',
      ownerEmpId: 'training',
      createdAt: now,
      updatedAt: now
    },
    {
      code: 'BASICCHANA',
      name: 'ห้องสอบพื้นฐาน Hana (Basic Hana Training)',
      department: 'HRD / Training Center',
      ownerEmpId: 'training',
      createdAt: now,
      updatedAt: now
    },
    {
      code: 'LINUS2X-QA',
      name: 'ห้องสอบ Inspection for LINUS2X Product',
      department: 'Production / QA Inspection',
      ownerEmpId: 'training',
      createdAt: now,
      updatedAt: now
    },
    {
      code: 'HANA-ESD01',
      name: 'ห้องสอบมาตรฐานความปลอดภัยและ ESD',
      department: 'Engineering / Safety',
      ownerEmpId: 'training',
      createdAt: now,
      updatedAt: now
    }
  ];
}

// ชุดข้อสอบมาตรฐาน: แบบวัดผลการปฐมนิเทศ พนักงานรายวัน 25 ข้อ (จากไฟล์จริงของ Hana)
function getOrientation25Quiz() {
  const rawItems = [
    ['วันทำงานปกติของพนักงานรายวันใน 1 สัปดาห์ มีวันทำงาน 6 วัน และมีวันหยุด 1 วัน', 'True'],
    ['ระยะเวลาในการทดลองงานของพนักงานใหม่คือ 90 วัน โดยนับรวมวันหยุดด้วย', 'True'],
    ['บริษัทกำหนดกะในการทำงานของพนักงานรายวันไว้ 3 กะต่อวัน', 'False'],
    ['พนักงานรายวันที่ทำงานในกะเช้าจะต้องทำงาน รวม OT Auto ตั้งแต่เวลา 07.00 – 17.55 น.', 'True'],
    ['บริษัทกำหนดให้มีวันหยุดประเพณีของบริษัทไว้ 13 วัน โดยรวมถึงวันแรงงานแห่งชาติด้วย', 'False'],
    ['พนักงานที่ทำงานในกะกลางคืนจะได้รับค่ากะจำนวน 45 บาทต่อวัน', 'True'],
    ['พนักงานที่ทำงาน 8 ชั่วโมงทำงาน รวม ทำ OT Auto จะได้รับค่าอาหาร 30 บาท', 'True'],
    ['พนักงานรายวันจะได้รับค่าเดินทางวันละ 25 บาท', 'True'],
    ['บริษัทจะจ่ายเบี้ยขยันประจำงวด ให้กับพนักงานรายวันที่ไม่ป่วย สาย ลา ขาด โดยจ่ายให้งวดค่าจ้างละ 300 บาท', 'False'],
    ['พนักงานทำงานครบทดลองงานถึงจะสามารถสมัคร สวัสดิการกองทุนสำรองเลี้ยงชีพได้', 'False'],
    ['พนักงานรายวันจะมีสิทธิหยุดพักผ่อนประจำปี (พักร้อน) เมื่อทำงานครบทดลองงาน', 'True'],
    ['พนักงานหญิงตั้งครรภ์ มีสิทธิลาคลอดก่อนและหลังคลอดได้ ครรภ์หนึ่งไม่เกิน 120 วัน โดยบริษัทฯ จ่ายค่าจ้างเท่ากับค่าจ้างในวันทำงานตลอดระยะเวลาที่ลา แต่ไม่เกิน 60 วัน', 'True'],
    ['พนักงานที่ทำงานครบ 1 ปีขึ้นไป จึงจะสามารถใช้สิทธิการลาสมรสได้เป็นจำนวน 3 วันทำงาน และลาได้เพียงครั้งเดียว', 'True'],
    ['พนักงานที่ผ่านการทดลองงานแล้วเท่านั้นจึงจะสามารถใช้สิทธิลางานศพได้', 'False'],
    ['พนักงานต้องทำงานครบทดลองงาน ถึงจะเบิกเงินช่วยเหลือค่าการศึกษาบุตรได้', 'False'],
    ['พนักงานทุกคนจะต้องติดบัตรประจำตัวพนักงานตลอดเวลาที่อยู่ในบริเวณบริษัท', 'True'],
    ['พนักงานจะสมัครสหกรณ์ออมทรัพย์ของบริษัทต้องทำงานครบทดลองงาน', 'True'],
    ['พนักงานที่ทำงานล่วงเวลาในวันทำงานปกติ จะได้รับค่าล่วงเวลาเป็นจำนวน 1.5 เท่าของค่าแรงปกติต่อชั่วโมงการทำงานล่วงเวลา', 'True'],
    ['พนักงานต้อง ส่งซักชุดสม็อกตามตารางที่หัวหน้างานแจ้งไว้พร้อมกับเพื่อนในไลน์ โดยห้ามไม่ให้มาส่งซักเองคนเดียว', 'True'],
    ['พนักงานต้องไม่ย้าย ล๊อกเกอร์เองหากไม่ได้รับอนุญาต และห้ามนำสิ่งของผิดกฎหมายไว้ในตู้ล๊อกเกอร์โดยเด็ดขาด', 'True'],
    ['พนักงานที่ขาดงานเป็นเวลา 3 วันทำงานติดต่อกันโดยไม่แจ้งให้บริษัททราบ ถือว่าพ้นสภาพจากการเป็นพนักงานของบริษัท เว้นแต่การขาดงานนั้นมีเหตุผลอันสมควร', 'True'],
    ['กรณีพนักงานที่ยังไม่ได้รับสิทธิการรักษาพยาบาลตามสิทธิของประกันสังคม หากพนักงานเจ็บป่วยควรเข้ารับการรักษาที่โรงพยาบาลของรัฐบาล เพื่อสามารถเบิกค่ารักษากับบริษัทได้เต็มจำนวน', 'True'],
    ['กรณีพนักงานเจ็บป่วยฉุกเฉิน หรือประสบอุบัติเหตุ และไม่ได้เข้ารับการรักษาในโรงพยาบาลตามสิทธิประกันสังคม จะต้องทำการแจ้งให้เจ้าหน้าที่การบุคคลทราบโดยทันทีที่สามารถทำได้', 'True'],
    ['PDPA คือ พระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล ซึ่งกฎหมายที่ถูกสร้างมาเพื่อป้องกันการละเมิดข้อมูลส่วนบุคคลของทุกคน รวมถึงการจัดเก็บข้อมูลและนำไปใช้โดยไม่ได้แจ้งให้ทราบ และไม่ได้รับความยินยอมจากเจ้าของข้อมูลเสียก่อน', 'True'],
    ['Corporate Code Of Conduct เป็นจริยธรรมธุรกิจขององค์กร ซึ่งประกอบด้วยเรื่องของ ความสัมพันธ์ต่อลูกค้า ความสัมพันธ์ต่อซัพพลายเออร์และผู้รับเหมา ความสัมพันธ์ต่อผู้ถือหุ้นและกลุ่มการเงิน ความสัมพันธ์ระหว่างบริษัทและพนักงาน และความสัมพันธ์ต่อกลุ่มอื่น ๆ ที่เกี่ยวข้อง', 'True']
  ];

  return {
    id: 'QUIZ_HANA_ORIENT_25',
    title: 'แบบวัดผลการปฐมนิเทศ พนักงานรายวัน 25 ข้อ',
    subject: 'HRD / ทั่วไป',
    createdBy: 'training',
    shareCode: 'HANA-269251',
    createdAt: '2026-11-17T08:00:00.000Z',
    updatedAt: '2026-11-17T08:00:00.000Z',
    questions: rawItems.map((item, idx) => ({
      id: 'Q_OR_' + (idx + 1),
      type: 'TF',
      text: item[0],
      options: ['True', 'False'],
      correctAnswer: item[1],
      explanation: '',
      points: 1
    }))
  };
}

// ข้อมูลเริ่มต้นของระบบ
function getInitialSeedState() {
  const orientQuiz = getOrientation25Quiz();
  const thaiQuizId = 'QUIZ_THAI_ELEC_02';
  const defaultSessionId = 'SESS_THANAT01_ORIENT';

  return {
    rooms: getDefaultRooms(),
    quizzes: [
      orientQuiz,
      {
        id: thaiQuizId,
        title: 'แบบทดสอบพื้นฐานอิเล็กทรอนิกส์และ ESD (Hana Basic Electronics)',
        subject: 'วิศวกรรมไฟฟ้า / อิเล็กทรอนิกส์',
        createdBy: 'training',
        shareCode: 'HANA-889201',
        createdAt: '2026-11-16T08:30:00.000Z',
        updatedAt: '2026-11-16T08:30:00.000Z',
        questions: [
          {
            id: 'TQ1',
            type: 'MC',
            text: 'ตามกฎของโอห์ม (Ohm\'s Law) ความสัมพันธ์ระหว่างแรงดัน (V) กระแส (I) และความต้านทาน (R) ข้อใดถูกต้อง?',
            options: ['A. V = I × R', 'B. V = I / R', 'C. R = V × I', 'D. I = V × R'],
            correctAnswer: 'A',
            explanation: 'แรงดันไฟฟ้า (V) เท่ากับ กระแสไฟฟ้า (I) คูณกับความต้านทาน (R)',
            points: 1
          },
          {
            id: 'TQ2',
            type: 'TF',
            text: 'ไดโอด (Diode) เป็นอุปกรณ์สารกึ่งตัวนำที่ยอมให้กระแสไฟฟ้าไหลผ่านได้ทิศทางเดียว',
            options: ['True', 'False'],
            correctAnswer: 'True',
            explanation: 'ไดโอดยอมให้กระแสไหลผ่านเมื่อไบอัสตรง (Forward Bias)',
            points: 1
          },
          {
            id: 'TQ3',
            type: 'SA',
            text: 'หน่วยวัดค่าความต้านทานไฟฟ้าคืออะไร?',
            options: [],
            correctAnswer: 'โอห์ม',
            explanation: 'หน่วยวัดความต้านทานไฟฟ้าคือ โอห์ม (Ohm, Ω)',
            points: 1
          }
        ]
      }
    ],
    activeSession: {
      id: defaultSessionId,
      roomCode: 'THANAT01',
      quizId: orientQuiz.id,
      quizTitle: orientQuiz.title,
      trainerUsername: 'training',
      activityType: 'quiz',
      status: 'active',
      settings: {
        deliveryMethod: 'instant_feedback',
        requireNames: true,
        shuffle: true,
        shuffleAnswers: true,
        instantFeedback: true,
        showFinalScore: true,
        oneAttempt: false,
        timeLimitEnabled: false,
        timeLimitMinutes: 15,
        activityMonitoring: false,
        restrictionsEnabled: false,
        blockCopyPaste: false,
        accessPasscode: '',
        teacherPacedIndex: 0
      },
      startedAt: '2026-11-17T08:40:00.000Z'
    },
    responses: [],
    reports: [],
    clearedSessionIds: []
  };
}

let appState = loadAppState();
let builderEditingQuizId = null;
let builderQuestions = [];
let pendingLaunchType = 'quiz';
let selectedDeliveryMethod = 'instant_feedback';
let currentReportDetailId = null;
let activeExportTab = 'excel';

// Student state
let currentStudent = {
  id: '',
  name: '',
  teamName: '',
  roomCode: 'THANAT01',
  currentIndex: 0,
  questionOrder: [],
  optionOrderMap: {},
  selectedOption: '',
  answers: {},
  tabSwitches: 0,
  monitoringLog: [],
  timerInterval: null,
  remainingSeconds: 0,
  monitoringActive: false
};

const TRAINER_AUTH_KEY = 'HANA_EXAM_TRAINER_SESSION_V2';
const TRAINER_ACCOUNTS_KEY = 'HANA_EXAM_TRAINER_ACCOUNTS_V1';
const EMPLOYEE_DIRECTORY_SPREADSHEET_ID = '163RszY_6sDDQXxWiPlkw7g5HCj_U4N49H7CMCmzWPEw';
const MASTER_ADMIN_USERNAME = 'training';
const MASTER_ADMIN_PASSWORD = 'training2026';

let currentTrainer = null;
let employeeDirectoryCache = null;
let employeeDirectoryLoadingPromise = null;
let employeeLookupDebounceTimer = null;
let currentResolvedEmployee = null;
let adminVisiblePasswordRows = {};

function getDefaultTrainerAccounts() {
  return [
    {
      username: MASTER_ADMIN_USERNAME,
      password: MASTER_ADMIN_PASSWORD,
      name: 'Training Admin (ผู้ดูแลระบบ)',
      department: 'HRD / Training Center',
      defaultRoom: 'HANA01',
      role: 'admin',
      active: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      lastLogin: ''
    }
  ];
}

function loadLocalTrainerAccounts() {
  try {
    const raw = localStorage.getItem(TRAINER_ACCOUNTS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) {
        if (!arr.some(a => String(a.username || '').toLowerCase() === MASTER_ADMIN_USERNAME)) {
          arr.unshift(getDefaultTrainerAccounts()[0]);
        }
        return arr;
      }
    }
  } catch (e) {}
  const def = getDefaultTrainerAccounts();
  localStorage.setItem(TRAINER_ACCOUNTS_KEY, JSON.stringify(def));
  return def;
}

function saveLocalTrainerAccounts(accounts) {
  const list = Array.isArray(accounts) ? accounts.slice() : getDefaultTrainerAccounts();
  if (!list.some(a => String(a.username || '').toLowerCase() === MASTER_ADMIN_USERNAME)) {
    list.unshift(getDefaultTrainerAccounts()[0]);
  }
  localStorage.setItem(TRAINER_ACCOUNTS_KEY, JSON.stringify(list));
  return list;
}

function loadTrainerSession() {
  try {
    const raw = sessionStorage.getItem(TRAINER_AUTH_KEY) || localStorage.getItem(TRAINER_AUTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.username || parsed.employeeId)) return parsed;
    }
  } catch (e) {}
  return null;
}

function saveTrainerSession(trainerObj) {
  currentTrainer = trainerObj;
  if (trainerObj) {
    sessionStorage.setItem(TRAINER_AUTH_KEY, JSON.stringify(trainerObj));
    localStorage.setItem(TRAINER_AUTH_KEY, JSON.stringify(trainerObj));
  } else {
    sessionStorage.removeItem(TRAINER_AUTH_KEY);
    localStorage.removeItem(TRAINER_AUTH_KEY);
  }
  updateTrainerNavbarBadge();
}

function isCurrentUserAdmin() {
  return Boolean(currentTrainer && String(currentTrainer.role || '').toLowerCase() === 'admin');
}

function getCurrentTrainerUsername() {
  return String(currentTrainer?.username || currentTrainer?.employeeId || '').trim();
}

function sameTrainerId(a, b) {
  const sA = String(a || '').trim().toLowerCase();
  const sB = String(b || '').trim().toLowerCase();
  if (!sA || !sB) return false;
  if (sA === sB) return true;
  if (/^\d+$/.test(sA) && /^\d+$/.test(sB)) {
    return (sA.replace(/^0+/, '') || '0') === (sB.replace(/^0+/, '') || '0');
  }
  return false;
}

function getVisibleRooms() {
  const allRooms = Array.isArray(appState.rooms) ? appState.rooms : [];
  if (!currentTrainer || isCurrentUserAdmin()) return allRooms;
  const myUser = getCurrentTrainerUsername();
  const myDefaultRoom = String(currentTrainer.defaultRoom || '').trim().toUpperCase();
  return allRooms.filter(rm => {
    if (!rm) return false;
    const owner = String(rm.ownerEmpId || '').trim();
    const code = String(rm.code || '').trim().toUpperCase();
    return sameTrainerId(owner, myUser) || (myDefaultRoom && code === myDefaultRoom);
  });
}

function getVisibleQuizzes() {
  const allQuizzes = Array.isArray(appState.quizzes) ? appState.quizzes : [];
  if (!currentTrainer || isCurrentUserAdmin()) return allQuizzes;
  const myUser = getCurrentTrainerUsername();
  return allQuizzes.filter(q => {
    if (!q) return false;
    return sameTrainerId(q.createdBy, myUser);
  });
}

function isSessionVisibleToCurrentTrainer(session) {
  if (!session) return false;
  if (!currentTrainer || isCurrentUserAdmin()) return true;
  const myUser = getCurrentTrainerUsername();
  const sessOwner = String(session.trainerUsername || '').trim();
  if (sessOwner) return sameTrainerId(sessOwner, myUser);
  const myRoomCodes = new Set(getVisibleRooms().map(r => String(r.code || '').toUpperCase()));
  const sessRoom = String(session.roomCode || '').toUpperCase();
  if (!myRoomCodes.has(sessRoom)) return false;
  const quiz = (appState.quizzes || []).find(q => q.id === session.quizId);
  if (quiz && quiz.createdBy && !sameTrainerId(quiz.createdBy, myUser)) {
    return false;
  }
  return true;
}

function getVisibleReports() {
  const allReports = Array.isArray(appState.reports) ? appState.reports : [];
  if (!currentTrainer || isCurrentUserAdmin()) return allReports;
  const myUser = getCurrentTrainerUsername();
  const myRoomCodes = new Set(getVisibleRooms().map(r => String(r.code || '').toUpperCase()));
  return allReports.filter(rp => {
    if (!rp) return false;
    const owner = String(rp.createdBy || '').trim();
    if (owner) return sameTrainerId(owner, myUser);
    return myRoomCodes.has(String(rp.roomCode || '').toUpperCase());
  });
}

function updateTrainerNavbarBadge() {
  const empEl = document.getElementById('navTrainerEmpId');
  const pillEl = document.getElementById('trainerUserPill');
  const usersTabBtn = document.getElementById('navTabUsers');
  const isAdmin = isCurrentUserAdmin();

  if (usersTabBtn) {
    usersTabBtn.style.display = isAdmin ? 'inline-flex' : 'none';
  }
  if (!empEl) return;
  if (currentTrainer && (currentTrainer.username || currentTrainer.employeeId)) {
    const label = currentTrainer.username || currentTrainer.employeeId;
    empEl.textContent = isAdmin ? ('👑 ' + label.toUpperCase()) : ('👤 ' + label);
    if (pillEl) {
      pillEl.title = `${isAdmin ? 'ผู้ดูแลระบบ (Admin)' : 'ผู้สอน (Trainer)'}: ${currentTrainer.name || label}`;
    }
  } else {
    empEl.textContent = 'GUEST';
  }
}

function showTrainerLoginGate(show) {
  const screen = document.getElementById('trainerLoginScreen');
  if (!screen) return;
  screen.classList.toggle('hidden', !show);
  if (show) {
    const errEl = document.getElementById('trainerLoginError');
    if (errEl) errEl.style.display = 'none';
    setTimeout(() => document.getElementById('loginEmpIdInput')?.focus(), 80);
  }
}

function toggleLoginPasswordVisibility() {
  const inp = document.getElementById('loginPasswordInput');
  if (!inp) return;
  inp.type = inp.type === 'password' ? 'text' : 'password';
}

function enterStudentPortalFromLogin() {
  showTrainerLoginGate(false);
  toggleStudentPortalMode(true);
}

/**
 * ระบบ Login แบบควบคุมสิทธิ์โดย Admin (ยกเลิกการใช้รหัสพนักงาน + 4 ตัวท้ายแล้ว)
 * - Master Admin: user = training, password = training2026
 * - ผู้สอน (Trainer): ใช้ Username และ Password ที่ Admin สร้างให้เท่านั้น
 */
async function handleTrainerLoginSubmit(event) {
  event.preventDefault();
  const userInput = document.getElementById('loginEmpIdInput');
  const pwdInput = document.getElementById('loginPasswordInput');
  const errEl = document.getElementById('trainerLoginError');
  const btn = document.getElementById('trainerLoginSubmitBtn');

  const username = (userInput?.value || '').trim();
  const usernameLower = username.toLowerCase();
  const pwd = (pwdInput?.value || '').trim();

  const showErr = (msg) => {
    if (errEl) {
      errEl.textContent = '⚠️ ' + msg;
      errEl.style.display = 'block';
    }
  };

  if (!username || !pwd) {
    return showErr('กรุณากรอก Username และ Password');
  }

  if (errEl) errEl.style.display = 'none';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ กำลังตรวจสอบสิทธิ์...';
  }

  let trainerObj = null;

  // 1. ตรวจสอบ Master Admin (training / training2026)
  if (usernameLower === MASTER_ADMIN_USERNAME && pwd === MASTER_ADMIN_PASSWORD) {
    trainerObj = {
      username: MASTER_ADMIN_USERNAME,
      employeeId: MASTER_ADMIN_USERNAME,
      name: 'Training Admin (ผู้ดูแลระบบ)',
      department: 'HRD / Training Center',
      defaultRoom: 'HANA01',
      role: 'admin'
    };
    if (appSettings.gasWebAppUrl) {
      callGoogleScript({ action: 'trainerLogin', username: username, password: pwd });
    }
  } else {
    // 2. ตรวจสอบบัญชีผู้สอนที่ Admin กำหนดไว้ใน Google Sheets (TrainerAccounts)
    let cloudChecked = false;
    if (appSettings.gasWebAppUrl) {
      let res = await callGoogleScript({
        action: 'trainerLogin',
        username: username,
        password: pwd
      });
      // กรณีรหัสพนักงานขึ้นต้นด้วย 0 (เช่น 056894) แต่ฝั่ง Sheet เดิมเก็บแบบตัด 0 (56894) ให้ลองจับคู่แบบตัด 0 อัตโนมัติและคงชื่อ 056894 ไว้
      if ((!res || res.status !== 'ok') && /^0\d+$/.test(username)) {
        const noZeroUser = username.replace(/^0+/, '') || '0';
        const retryRes = await callGoogleScript({
          action: 'trainerLogin',
          username: noZeroUser,
          password: pwd
        });
        if (retryRes && retryRes.status === 'ok' && retryRes.trainer) {
          res = retryRes;
          res.trainer.username = username;
          res.trainer.employeeId = username;
        }
      }
      if (res && res.status === 'ok' && res.trainer) {
        trainerObj = res.trainer;
        if (/^0\d+$/.test(username) && sameTrainerId(trainerObj.username, username)) {
          trainerObj.username = username;
          trainerObj.employeeId = username;
        }
        cloudChecked = true;
      } else if (res && res.status === 'error' && !String(res.message || '').includes('Unknown action')) {
        // กรณี Code.gs เวอร์ชันใหม่ตอบปฏิเสธชัดเจน (เช่น รหัสผิดหรือถูกระงับ)
        // แต่เช็ก Local Cache เผื่อ Admin เพิ่งสร้างบัญชีบนเครื่องนี้แต่ยังไม่ได้ Deploy Code.gs ใหม่
        const localAccounts = loadLocalTrainerAccounts();
        const localHit = localAccounts.find(a =>
          sameTrainerId(a.username, username) &&
          String(a.password || '').trim() === pwd &&
          a.active !== false
        );
        if (localHit && String(res.message || '').includes('4 ตัวท้าย')) {
          // แปลว่าฝั่ง Apps Script ยังเป็น Code.gs เก่าอยู่ ให้ใช้บัญชีที่ Admin สร้างในเครื่องได้
          trainerObj = {
            username: username,
            employeeId: username,
            name: localHit.name || username,
            department: localHit.department || 'Training / HRD',
            defaultRoom: localHit.defaultRoom || 'HANA01',
            role: localHit.role || 'trainer'
          };
        } else {
          cloudChecked = true;
          if (btn) {
            btn.disabled = false;
            btn.textContent = '🔐 เข้าสู่ระบบ (Sign In)';
          }
          return showErr(res.message || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (กรุณาติดต่อ Admin เพื่อขอรับบัญชีผู้สอน)');
        }
      }
    }

    // 3. Fallback ตรวจสอบบัญชีที่ Admin สร้างไว้ใน Local Storage (กรณีออฟไลน์หรือยังไม่ได้ Deploy Code.gs ใหม่)
    if (!trainerObj && !cloudChecked) {
      const localAccounts = loadLocalTrainerAccounts();
      const hit = localAccounts.find(a => sameTrainerId(a.username, username));
      if (hit) {
        if (hit.active === false) {
          if (btn) {
            btn.disabled = false;
            btn.textContent = '🔐 เข้าสู่ระบบ (Sign In)';
          }
          return showErr('บัญชีผู้สอนนี้ถูกระงับการใช้งาน กรุณาติดต่อ Admin');
        }
        if (String(hit.password || '').trim() === pwd) {
          const finalUser = (/^0\d+$/.test(username) || !hit.username) ? username : hit.username;
          trainerObj = {
            username: finalUser,
            employeeId: finalUser,
            name: hit.name || finalUser,
            department: hit.department || 'Training / HRD',
            defaultRoom: hit.defaultRoom || 'HANA01',
            role: hit.role || 'trainer'
          };
        }
      }
    }
  }

  if (btn) {
    btn.disabled = false;
    btn.textContent = '🔐 เข้าสู่ระบบ (Sign In)';
  }

  if (!trainerObj) {
    return showErr('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (กรุณาติดต่อ Admin เพื่อกำหนด User และ Password)');
  }

  saveTrainerSession(trainerObj);

  const trainerOwnerId = String(trainerObj.username || trainerObj.employeeId || '').trim();
  const baseDefaultRoom = String(trainerObj.defaultRoom || 'HANA01').toUpperCase();
  ensureRoomExistsInList(baseDefaultRoom, `ห้องสอบของ ${trainerObj.name || trainerOwnerId}`, trainerObj.department || 'Training / HRD', trainerOwnerId);

  // หากแท็บนี้ยังไม่มีห้องประจำแท็บ ให้ใช้ห้องประจำตัวของ user (หรือหากห้องนั้นกำลังเปิดสอบในแท็บอื่น ให้ยังคงสลับ/สร้างห้องใหม่ได้อิสระ)
  let tabRoom = '';
  try { tabRoom = (sessionStorage.getItem(TAB_ROOM_STORAGE_KEY) || '').trim().toUpperCase(); } catch (e) {}
  const targetRoom = tabRoom || baseDefaultRoom;
  setTabRoomCode(targetRoom);

  const sessionsMap = appState.activeSessionsByRoom || {};
  const roomSess = sessionsMap[targetRoom] || (appState.activeSession && String(appState.activeSession.roomCode || '').toUpperCase() === targetRoom ? appState.activeSession : null);
  appState.activeSession = (roomSess && isSessionVisibleToCurrentTrainer(roomSess)) ? roomSess : null;
  saveAppState(false);

  // ล้างช่องค้นหาคลังข้อสอบป้องกันเบราว์เซอร์เติม Username อัตโนมัติลงในช่องค้นหา
  clearQuizSearchInput(false);
  setTimeout(() => clearQuizSearchInput(false), 350);

  updateRoomBadges();
  renderRoomsManagement();
  renderQuizLibrary();
  renderLiveResultsTable();
  renderReportsList();

  showTrainerLoginGate(false);
  switchTab('launch');
  pullAllDataFromGoogleSheets(false);
  if (isCurrentUserAdmin()) {
    refreshTrainerAccountsFromCloud();
  }
  showToast(
    isCurrentUserAdmin()
      ? `👑 ยินดีต้อนรับ Admin (${trainerObj.username}) — สามารถจัดการบัญชีผู้สอนได้ที่เมนู "👑 จัดการผู้สอน"`
      : `👋 ยินดีต้อนรับผู้สอน ${trainerObj.name || trainerObj.username} (ห้องสอบแท็บนี้: ${getTabRoomCode()})`
  );
}

function logoutTrainer() {
  if (!confirm('ต้องการออกจากระบบใช่หรือไม่?')) return;
  saveTrainerSession(null);
  clearQuizSearchInput(false);
  const pwdEl = document.getElementById('loginPasswordInput');
  if (pwdEl) pwdEl.value = '';
  switchTab('launch');
  showTrainerLoginGate(true);
  showToast('ออกจากระบบเรียบร้อยแล้ว');
}

// ================= ADMIN TRAINER ACCOUNT MANAGEMENT =================
function mergeCloudTrainerAccountsWithLocal(cloudAccounts) {
  const prevLocal = loadLocalTrainerAccounts();
  return (Array.isArray(cloudAccounts) ? cloudAccounts : []).map(acc => {
    const copy = Object.assign({}, acc);
    const localMatch = prevLocal.find(la => sameTrainerId(la.username, copy.username));
    // คงเลข 0 นำหน้าไว้หากในเครื่องบันทึกไว้เป็นรหัสขึ้นต้นด้วย 0 แต่ชีตเก่าตัดออก (จนกว่าจะ Deploy Code.gs ใหม่)
    if (localMatch && /^0\d+$/.test(String(localMatch.username || '')) && !String(copy.username || '').startsWith('0')) {
      copy.username = localMatch.username;
    }
    return copy;
  });
}

async function refreshTrainerAccountsFromCloud() {
  if (!appSettings.gasWebAppUrl) {
    renderAdminUsersTable();
    return;
  }
  const res = await callGoogleScript({ action: 'getTrainerAccounts' });
  if (res && res.status === 'ok' && Array.isArray(res.accounts)) {
    saveLocalTrainerAccounts(mergeCloudTrainerAccountsWithLocal(res.accounts));
  }
  renderAdminUsersTable();
}

function renderAdminUsersTable() {
  const container = document.getElementById('adminUsersTableContainer');
  const countEl = document.getElementById('adminUsersCount');
  if (!container) return;

  const accounts = loadLocalTrainerAccounts();
  if (countEl) countEl.textContent = accounts.length;

  container.innerHTML = `
    <table class="admin-users-table">
      <thead>
        <tr>
          <th>Username</th>
          <th>Password</th>
          <th>ชื่อ-นามสกุลผู้สอน</th>
          <th>แผนก</th>
          <th>ห้องสอบประจำตัว</th>
          <th>สิทธิ์ (Role)</th>
          <th>สถานะ</th>
          <th style="text-align:right;">จัดการ</th>
        </tr>
      </thead>
      <tbody>
        ${accounts.map(acc => {
          const uKey = String(acc.username || '').toLowerCase();
          const isMaster = uKey === MASTER_ADMIN_USERNAME;
          const showPwd = Boolean(adminVisiblePasswordRows[uKey]);
          const maskedPwd = showPwd ? escapeHtml(acc.password || '') : '••••••••';
          return `
            <tr>
              <td><code style="font-weight:700;color:#1e3a8a;background:#eff6ff;padding:3px 7px;border-radius:5px;">${escapeHtml(acc.username)}</code></td>
              <td>
                <span style="font-family:monospace;font-weight:600;">${maskedPwd}</span>
                <button type="button" onclick="toggleAdminRowPassword('${escapeHtml(acc.username)}')" style="background:none;border:none;cursor:pointer;margin-left:4px;font-size:0.85rem;" title="แสดง/ซ่อนรหัสผ่าน">👁</button>
              </td>
              <td style="font-weight:600;">${escapeHtml(acc.name || acc.username)}</td>
              <td>${escapeHtml(acc.department || '-')}</td>
              <td><span class="soc-code-pill">${escapeHtml(acc.defaultRoom || 'HANA01')}</span></td>
              <td>
                ${acc.role === 'admin'
                  ? '<span class="soc-code-pill" style="background:#fef3c7;color:#92400e;">👑 Admin</span>'
                  : '<span class="soc-code-pill" style="background:#e0f2fe;color:#0369a1;">👨‍🏫 Trainer</span>'}
              </td>
              <td>
                ${acc.active !== false
                  ? '<span class="soc-code-pill" style="background:#dcfce7;color:#166534;">● ใช้งานอยู่</span>'
                  : '<span class="soc-code-pill" style="background:#fee2e2;color:#b91c1c;">✕ ระงับสิทธิ์</span>'}
              </td>
              <td style="text-align:right;white-space:nowrap;">
                ${isMaster
                  ? '<span style="font-size:0.76rem;color:#64748b;">บัญชีหลัก (Master Admin)</span>'
                  : `
                    <button type="button" class="btn-outline" style="padding:4px 9px;font-size:0.78rem;" onclick="editAdminTrainerAccount('${escapeHtml(acc.username)}')">✏️ แก้ไข</button>
                    <button type="button" class="btn-outline" style="padding:4px 9px;font-size:0.78rem;" onclick="toggleAdminTrainerActive('${escapeHtml(acc.username)}')">${acc.active !== false ? '🚫 ระงับ' : '✅ เปิดใช้'}</button>
                    <button type="button" class="btn-outline" style="padding:4px 8px;font-size:0.78rem;color:#dc2626;" onclick="deleteAdminTrainerAccount('${escapeHtml(acc.username)}')">🗑</button>
                  `}
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
}

function toggleAdminRowPassword(username) {
  const key = String(username || '').toLowerCase();
  adminVisiblePasswordRows[key] = !adminVisiblePasswordRows[key];
  renderAdminUsersTable();
}

function resetAdminTrainerForm() {
  const form = document.getElementById('adminTrainerAccountForm');
  if (form) form.reset();
  const uEl = document.getElementById('adminUserUsername');
  if (uEl) uEl.readOnly = false;
  const heading = document.getElementById('adminUserFormHeading');
  if (heading) heading.textContent = '➕ เพิ่ม / แก้ไขบัญชีผู้สอน';
}

function editAdminTrainerAccount(username) {
  const accounts = loadLocalTrainerAccounts();
  const acc = accounts.find(a => String(a.username || '').toLowerCase() === String(username || '').toLowerCase());
  if (!acc) return;
  document.getElementById('adminUserUsername').value = acc.username;
  document.getElementById('adminUserUsername').readOnly = true;
  document.getElementById('adminUserPassword').value = acc.password || '';
  document.getElementById('adminUserName').value = acc.name || '';
  document.getElementById('adminUserDept').value = acc.department || '';
  document.getElementById('adminUserRoom').value = acc.defaultRoom || '';
  document.getElementById('adminUserRole').value = acc.role || 'trainer';
  const heading = document.getElementById('adminUserFormHeading');
  if (heading) heading.textContent = `✏️ แก้ไขบัญชีผู้สอน: ${acc.username}`;
  document.getElementById('adminUserPassword')?.focus();
}

async function saveAdminTrainerAccount(event) {
  event.preventDefault();
  if (!isCurrentUserAdmin()) return showToast('เฉพาะ Admin เท่านั้นที่สามารถจัดการบัญชีผู้สอนได้');

  const username = (document.getElementById('adminUserUsername')?.value || '').trim();
  const password = (document.getElementById('adminUserPassword')?.value || '').trim();
  const name = (document.getElementById('adminUserName')?.value || '').trim() || username;
  const department = (document.getElementById('adminUserDept')?.value || '').trim() || 'Training / HRD';
  const rawRoom = (document.getElementById('adminUserRoom')?.value || '').trim().toUpperCase().replace(/\s+/g, '-');
  const defaultRoom = rawRoom || ('HANA-' + username.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().substring(0, 8));
  const role = document.getElementById('adminUserRole')?.value || 'trainer';

  if (!username || !password) {
    return showToast('กรุณากรอก Username และ Password ให้ครบถ้วน');
  }

  const accounts = loadLocalTrainerAccounts();
  const idx = accounts.findIndex(a => sameTrainerId(a.username, username));
  const accObj = {
    username: username,
    password: password,
    name: name,
    department: department,
    defaultRoom: defaultRoom,
    role: username.toLowerCase() === MASTER_ADMIN_USERNAME ? 'admin' : role,
    active: idx !== -1 ? accounts[idx].active !== false : true,
    createdAt: idx !== -1 ? (accounts[idx].createdAt || new Date().toISOString()) : new Date().toISOString(),
    lastLogin: idx !== -1 ? (accounts[idx].lastLogin || '') : ''
  };

  if (idx !== -1) accounts[idx] = accObj;
  else accounts.push(accObj);

  saveLocalTrainerAccounts(accounts);
  ensureRoomExistsInList(defaultRoom, `ห้องสอบของ ${name}`, department, username);
  renderAdminUsersTable();
  renderRoomsManagement();
  resetAdminTrainerForm();

  if (appSettings.gasWebAppUrl) {
    const res = await callGoogleScript({ action: 'saveTrainerAccount', account: accObj });
    if (res && res.status === 'ok' && Array.isArray(res.accounts)) {
      saveLocalTrainerAccounts(mergeCloudTrainerAccountsWithLocal(res.accounts));
      renderAdminUsersTable();
    }
  }
  showToast(`✅ บันทึกบัญชีผู้สอน "${username}" (ห้อง: ${defaultRoom}) เรียบร้อยแล้ว!`);
}

async function toggleAdminTrainerActive(username) {
  if (!isCurrentUserAdmin()) return;
  if (String(username).toLowerCase() === MASTER_ADMIN_USERNAME) return;
  const accounts = loadLocalTrainerAccounts();
  const acc = accounts.find(a => sameTrainerId(a.username, username));
  if (!acc) return;
  acc.active = acc.active === false;
  saveLocalTrainerAccounts(accounts);
  renderAdminUsersTable();
  if (appSettings.gasWebAppUrl) {
    await callGoogleScript({ action: 'saveTrainerAccount', account: acc });
  }
  showToast(acc.active ? `✅ เปิดใช้งานบัญชี "${acc.username}" แล้ว` : `🚫 ระงับสิทธิ์บัญชี "${acc.username}" แล้ว`);
}

async function deleteAdminTrainerAccount(username) {
  if (!isCurrentUserAdmin()) return;
  if (String(username).toLowerCase() === MASTER_ADMIN_USERNAME) {
    return showToast('ไม่สามารถลบบัญชี Master Admin ได้');
  }
  if (!confirm(`ต้องการลบบัญชีผู้สอน "${username}" ใช่หรือไม่?`)) return;
  let accounts = loadLocalTrainerAccounts();
  accounts = accounts.filter(a => !sameTrainerId(a.username, username));
  saveLocalTrainerAccounts(accounts);
  renderAdminUsersTable();
  if (appSettings.gasWebAppUrl) {
    await callGoogleScript({ action: 'deleteTrainerAccount', username: username });
    if (/^0\d+$/.test(String(username))) {
      await callGoogleScript({ action: 'deleteTrainerAccount', username: String(username).replace(/^0+/, '') });
    }
  }
  showToast(`🗑 ลบบัญชีผู้สอน "${username}" เรียบร้อยแล้ว`);
}

// ================= INITIALIZATION =================
window.addEventListener('DOMContentLoaded', async () => {
  loadSettings();
  currentTrainer = loadTrainerSession();
  updateTrainerNavbarBadge();
  clearQuizSearchInput(false);

  // 1. ตรวจสอบว่ามีข้อมูลข้อสอบแนบมากับ URL หรือไม่ (?mode=student&room=...&exam=...)
  const params = new URLSearchParams(window.location.search);
  const examPayloadParam = params.get('exam');
  if (examPayloadParam) {
    importExamFromUrlParam(examPayloadParam);
  }

  if (currentTrainer && (currentTrainer.username || currentTrainer.employeeId) && params.get('mode') !== 'student') {
    const myUser = getCurrentTrainerUsername();
    const myDefaultRoom = String(currentTrainer.defaultRoom || 'HANA01').toUpperCase();
    ensureRoomExistsInList(myDefaultRoom, `ห้องสอบของ ${currentTrainer.name || myUser}`, currentTrainer.department || 'Training / HRD', myUser);
    const visRooms = getVisibleRooms();
    let curTabRoom = getTabRoomCode();
    if (!isCurrentUserAdmin() && visRooms.length > 0 && !visRooms.some(r => String(r.code).toUpperCase() === curTabRoom)) {
      curTabRoom = visRooms[0].code;
    }
    setTabRoomCode(curTabRoom);
    const sessionsMap = appState.activeSessionsByRoom || {};
    const tabSess = sessionsMap[curTabRoom] || (appState.activeSession && String(appState.activeSession.roomCode || '').toUpperCase() === curTabRoom ? appState.activeSession : null);
    appState.activeSession = (tabSess && isSessionVisibleToCurrentTrainer(tabSess)) ? tabSess : null;
  }

  ensureRoomExistsInList(appSettings.roomCode);
  updateRoomBadges();
  renderRoomsManagement();
  renderQuizLibrary();
  renderLiveResultsTable();
  renderReportsList();

  // ปิดเมนู Add Quiz เมื่อคลิกข้างนอก
  document.addEventListener('click', (e) => {
    const pop = document.getElementById('addQuizPopover');
    const btn = document.getElementById('addQuizBtn');
    if (pop && pop.classList.contains('open')) {
      if (!pop.contains(e.target) && !btn.contains(e.target)) {
        pop.classList.remove('open');
      }
    }
  });

  // 2. ตรวจสอบ URL พารามิเตอร์ว่าเปิดจากมือถือของผู้เข้าสอบหรือไม่ (?mode=student&room=...)
  if (params.get('room')) {
    const urlRoom = params.get('room').toUpperCase().trim();
    ensureRoomExistsInList(urlRoom);
    appSettings.roomCode = urlRoom;
    document.getElementById('stuRoomInput').value = appSettings.roomCode;
    // หากเปิดลิงก์สแกน QR ของห้องนี้โดยไม่มี &exam= และ activeSession เดิมในเครื่องเป็นของห้องอื่น (เช่นห้องเริ่มต้น THANAT01) ให้ล้างออกก่อนดึงจาก Google Sheets
    if (params.get('mode') === 'student' && urlImportedExamForRoom !== urlRoom) {
      if (appState.activeSession && String(appState.activeSession.roomCode || '').trim().toUpperCase() !== urlRoom) {
        appState.activeSession = null;
      }
    }
    updateRoomBadges();
    renderRoomsManagement();
  }

  if (params.get('mode') === 'student') {
    showTrainerLoginGate(false);
    studentRoomSyncInFlight = Boolean(appSettings.gasWebAppUrl);
    toggleStudentPortalMode(true);
    // ดึงข้อสอบล่าสุดของห้องนั้นจาก Google Sheets ทันทีที่เปิดหน้ามือถือ (สแกน QR Code)
    await syncStudentRoomSessionFromCloud(appSettings.roomCode);
  } else if (currentTrainer && (currentTrainer.username || currentTrainer.employeeId)) {
    showTrainerLoginGate(false);
    pullAllDataFromGoogleSheets(false);
    if (isCurrentUserAdmin()) {
      refreshTrainerAccountsFromCloud();
    }
  } else {
    // แสดงหน้า Login สำหรับผู้สอนก่อนเข้าใช้งาน
    showTrainerLoginGate(true);
  }

  // รับข้อมูล Real-time ข้ามแท็บ (คงห้องสอบและ activeSession ของแท็บนี้แยกอิสระจากแท็บอื่น!)
  const syncFromCrossTabState = () => {
    const isStudentMode = document.getElementById('view-student')?.classList.contains('active');
    const prevStudentRoom = currentStudent.roomCode;
    appState = loadAppState();
    const myRoom = isStudentMode ? (prevStudentRoom || getTabRoomCode()) : getTabRoomCode();
    const mapSess = appState.activeSessionsByRoom?.[myRoom] || null;
    if (mapSess && (isStudentMode || isSessionVisibleToCurrentTrainer(mapSess))) {
      appState.activeSession = mapSess;
    } else if (appState.activeSession && String(appState.activeSession.roomCode || '').toUpperCase() !== myRoom) {
      appState.activeSession = null;
    }
    renderLiveResultsTable();
    renderQuizLibrary();
    renderRoomsManagement();
    renderReportsList();
    updateStudentDetectedQuizBanner();
    syncStudentTeacherPacedIfActive();
  };

  if (liveChannel) {
    liveChannel.onmessage = (event) => {
      if (event.data && event.data.type === 'STATE_UPDATED') {
        syncFromCrossTabState();
      }
    };
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      syncFromCrossTabState();
    }
  });

  // ซิงค์ข้อมูลสดกับ Google Sheets ความเร็วสูงทุก 1.5 วินาที (และซิงก์ทันทีเมื่อสลับกลับมาดูหน้าจอ)
  setInterval(() => {
    if (appSettings.gasWebAppUrl && !document.hidden) {
      pollLiveFromGoogleSheet();
    }
  }, 1500);

  window.addEventListener('focus', () => {
    if (appSettings.gasWebAppUrl && document.getElementById('view-live')?.classList.contains('active')) {
      pollLiveFromGoogleSheet();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && appSettings.gasWebAppUrl && document.getElementById('view-live')?.classList.contains('active')) {
      pollLiveFromGoogleSheet();
    }
  });
});

// ================= URL EMBEDDED QUIZ COMPRESSION (100% CROSS-DEVICE GUARANTEE) =================
function buildEmbeddedStudentUrl(roomCode) {
  const code = String(roomCode || appSettings.roomCode || 'THANAT01').toUpperCase().trim();
  const baseUrl = window.location.origin + window.location.pathname;
  let url = `${baseUrl}?mode=student&room=${encodeURIComponent(code)}`;

  try {
    const session = (appState.activeSession && isSessionVisibleToCurrentTrainer(appState.activeSession)) ? appState.activeSession : null;
    const visQuizzes = getVisibleQuizzes();
    const quiz = (session ? appState.quizzes.find(q => q.id === session.quizId) : null) || visQuizzes[0];
    if (quiz && window.LZString) {
      const compactPayload = {
        s: session ? {
          id: session.id,
          r: code,
          t: session.activityType || 'quiz',
          st: session.status || 'active',
          cfg: session.settings || {}
        } : null,
        q: {
          id: quiz.id,
          t: quiz.title,
          sb: quiz.subject || 'HRD',
          sc: quiz.shareCode || 'HANA-269251',
          pp: quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80,
          qs: (quiz.questions || []).map(item => {
            const rawImg = String(item.imageUrl || '').trim();
            const dId = extractDriveFileId(rawImg);
            const compactImg = dId ? ('gd:' + dId) : (rawImg.startsWith('http') ? rawImg : '');
            const rawOptImgs = Array.isArray(item.optionImages) ? item.optionImages : [];
            const compactOptImgs = rawOptImgs.map(u => {
              const s = String(u || '').trim();
              const odId = extractDriveFileId(s);
              return odId ? ('gd:' + odId) : (s.startsWith('http') ? s : '');
            });
            const rowTuple = [
              item.type || 'TF',
              item.text || '',
              item.options || [],
              item.correctAnswer ?? 'True',
              compactImg
            ];
            if (compactOptImgs.some(Boolean)) {
              rowTuple.push(compactOptImgs);
            }
            return rowTuple;
          })
        }
      };
      const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(compactPayload));
      if (compressed && compressed.length < 14000) {
        url += `&exam=${compressed}`;
      }
    }
  } catch (e) {
    console.warn('Could not embed compressed quiz in URL:', e);
  }
  return url;
}

function importExamFromUrlParam(encodedStr) {
  try {
    if (!window.LZString || !encodedStr) return;
    const jsonStr = LZString.decompressFromEncodedURIComponent(encodedStr);
    if (!jsonStr) return;
    const data = JSON.parse(jsonStr);
    if (!data || !data.q) return;

    const importedQuiz = {
      id: data.q.id || ('QUIZ_URL_' + Date.now()),
      title: data.q.t || 'ชุดข้อสอบออนไลน์',
      subject: data.q.sb || 'ทั่วไป',
      shareCode: data.q.sc || 'HANA-EXAM',
      passPercent: data.q.pp !== undefined ? Number(data.q.pp) : 80,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      questions: (data.q.qs || []).map((arr, idx) => {
        let imgVal = String(arr[4] || '').trim();
        if (imgVal.startsWith('gd:')) {
          const driveId = imgVal.slice(3).trim();
          imgVal = driveId ? `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200` : '';
        }
        const rawOptImgs = Array.isArray(arr[5]) ? arr[5] : [];
        const optImgs = rawOptImgs.map(u => {
          let s = String(u || '').trim();
          if (s.startsWith('gd:')) {
            const dId = s.slice(3).trim();
            s = dId ? `https://drive.google.com/thumbnail?id=${dId}&sz=w1200` : '';
          }
          return s;
        });
        return {
          id: (data.q.id || 'Q') + '_' + (idx + 1),
          type: arr[0] || 'TF',
          text: arr[1] || '',
          options: Array.isArray(arr[2]) && arr[2].length > 0 ? arr[2] : (arr[0] === 'TF' ? ['True', 'False'] : []),
          correctAnswer: arr[3] !== undefined ? arr[3] : 'True',
          imageUrl: imgVal,
          optionImages: optImgs,
          points: 1
        };
      })
    };

    const existingIdx = appState.quizzes.findIndex(q => q.id === importedQuiz.id || q.title === importedQuiz.title);
    if (existingIdx !== -1) {
      const prevLocal = appState.quizzes[existingIdx];
      const prevQs = prevLocal?.questions || [];
      importedQuiz.questions.forEach((iq, qi) => {
        if (!iq.imageUrl && prevQs[qi]?.imageUrl) iq.imageUrl = prevQs[qi].imageUrl;
        const hasImpOpt = Array.isArray(iq.optionImages) && iq.optionImages.some(Boolean);
        const hasPrevOpt = Array.isArray(prevQs[qi]?.optionImages) && prevQs[qi].optionImages.some(Boolean);
        if (!hasImpOpt && hasPrevOpt) iq.optionImages = prevQs[qi].optionImages;
      });
      appState.quizzes[existingIdx] = importedQuiz;
    } else {
      appState.quizzes.unshift(importedQuiz);
    }

    const roomCode = (data.s?.r || appSettings.roomCode || 'THANAT01').toUpperCase();
    appSettings.roomCode = roomCode;
    const cfg = data.s?.cfg || {
      deliveryMethod: 'instant_feedback',
      requireNames: true,
      instantFeedback: data.s?.fb ?? true,
      shuffle: data.s?.sh ?? true,
      shuffleAnswers: true,
      showFinalScore: true
    };
    appState.activeSession = {
      id: data.s?.id || ('SESS_' + roomCode),
      roomCode: roomCode,
      quizId: importedQuiz.id,
      quizTitle: importedQuiz.title,
      activityType: data.s?.t || 'quiz',
      status: data.s?.st || 'active',
      settings: cfg,
      startedAt: new Date().toISOString()
    };
    urlImportedExamForRoom = roomCode;

    saveAppState(false);
    updateStudentDetectedQuizBanner();
  } catch (err) {
    console.warn('Failed to parse exam param from URL:', err);
  }
}

let studentRoomSyncInFlight = false;
let urlImportedExamForRoom = '';
let studentRoomInputDebounceTimer = null;

function updateStudentDetectedQuizBanner() {
  const banner = document.getElementById('stuDetectedQuizBanner');
  if (!banner) return;
  const targetRoom = String(document.getElementById('stuRoomInput')?.value || appSettings.roomCode || '').trim().toUpperCase();
  const session = appState.activeSession;
  const sessionMatchesRoom = Boolean(session && (!targetRoom || String(session.roomCode || '').trim().toUpperCase() === targetRoom));

  if (!session || !sessionMatchesRoom || session.status === 'finished' || session.status === 'cleared') {
    if (studentRoomSyncInFlight) {
      banner.textContent = `🔄 กำลังเชื่อมต่อและดึงข้อสอบห้อง ${targetRoom || appSettings.roomCode || ''}...`;
      banner.style.background = '#eff6ff';
      banner.style.color = '#0369a1';
    } else {
      banner.textContent = '⏳ ขณะนี้ยังไม่มีข้อสอบที่เปิดสอบในห้องนี้ กรุณารอผู้คุมสอบกด Launch';
      banner.style.background = '#f8fafc';
      banner.style.color = '#64748b';
    }
    return;
  }
  const quiz = appState.quizzes.find(q => q.id === session.quizId)
    || appState.quizzes.find(q => session.quizTitle && q.title === session.quizTitle)
    || null;
  if (quiz) {
    banner.style.background = '#eff6ff';
    banner.style.color = '#1e40af';
    banner.textContent = `📝 ชุดข้อสอบที่เปิดสอบ: ${quiz.title} (${(quiz.questions || []).length} ข้อ)`;
  } else {
    banner.style.background = '#eff6ff';
    banner.style.color = '#1e40af';
    banner.textContent = `📝 ห้องสอบเปิดแล้ว: ${session.quizTitle || 'กำลังโหลดชุดข้อสอบ...'}`;
  }

  // อัปเดตช่องกรอกตามเงื่อนไขที่ผู้ปล่อยข้อสอบตั้งไว้
  const cfg = session.settings || {};
  const nameLabel = document.getElementById('stuNameLabel');
  if (nameLabel) {
    nameLabel.textContent = cfg.requireNames === false
      ? 'รหัสประจำตัวพนักงาน (ไม่บังคับ)'
      : 'รหัสประจำตัวพนักงาน (Employee ID) *';
  }
  const teamGroup = document.getElementById('stuTeamSelectGroup');
  if (teamGroup) {
    teamGroup.style.display = (cfg.deliveryMethod === 'team_challenge' || session.activityType === 'team') ? 'block' : 'none';
  }
  const passGroup = document.getElementById('stuPasscodeGroup');
  if (passGroup) {
    passGroup.style.display = (cfg.restrictionsEnabled && cfg.accessPasscode) ? 'block' : 'none';
  }
}

function loadAppState() {
  try {
    let raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(PREV_STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) {
      const seed = getInitialSeedState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.rooms) || parsed.rooms.length === 0) {
      parsed.rooms = getDefaultRooms();
    }
    if (!Array.isArray(parsed.quizzes)) {
      parsed.quizzes = [];
    }
    if (!Array.isArray(parsed.responses)) {
      parsed.responses = [];
    }
    if (!Array.isArray(parsed.reports)) {
      parsed.reports = [];
    }
    if (!Array.isArray(parsed.clearedSessionIds)) {
      parsed.clearedSessionIds = [];
    }
    if (!parsed.studentAttemptHistory || typeof parsed.studentAttemptHistory !== 'object') {
      parsed.studentAttemptHistory = {};
    }
    if (!parsed.activeSessionsByRoom || typeof parsed.activeSessionsByRoom !== 'object') {
      parsed.activeSessionsByRoom = {};
    }
    if (parsed.activeSession && parsed.activeSession.roomCode && parsed.activeSession.status !== 'cleared' && parsed.activeSession.status !== 'finished') {
      const rCode = String(parsed.activeSession.roomCode).toUpperCase().trim();
      if (!parsed.activeSessionsByRoom[rCode]) {
        parsed.activeSessionsByRoom[rCode] = parsed.activeSession;
      }
    }

    const hasOrient25 = parsed.quizzes.some(q => q.id === 'QUIZ_HANA_ORIENT_25' || q.title.includes('แบบวัดผลการปฐมนิเทศ'));
    if (!hasOrient25) {
      parsed.quizzes.unshift(getOrientation25Quiz());
    }
    parsed.quizzes = parsed.quizzes.filter(q => q.id !== 'QUIZ_LIFE_SCI_01' || parsed.quizzes.length === 1);

    // ซิงค์ activeSession ประจำแท็บจาก activeSessionsByRoom
    const curTabRoom = getTabRoomCode();
    if (parsed.activeSessionsByRoom[curTabRoom]) {
      parsed.activeSession = parsed.activeSessionsByRoom[curTabRoom];
    } else if (parsed.activeSession && String(parsed.activeSession.roomCode || '').toUpperCase() !== curTabRoom) {
      parsed.activeSession = null;
    }

    // คงค่า activeSession = null ไว้หากถูกล้างหลังจากดาวน์โหลดรายงานแล้ว (เพื่อให้หน้า Live Results แสดงสถานะว่างตามรูปที่ 4)
    if (parsed.activeSession) {
      const currentQuizExists = parsed.quizzes.some(q => q.id === parsed.activeSession.quizId);
      if (!currentQuizExists) {
        parsed.activeSession = null;
      }
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    return parsed;
  } catch (e) {
    return getInitialSeedState();
  }
}

function saveAppState(broadcast = true) {
  try {
    // ผสาน activeSessionsByRoom จาก localStorage ล่าสุดเพื่อไม่ให้แท็บอื่นที่เปิดสอบคนละห้องถูกเขียนทับหายไป
    const existingRaw = localStorage.getItem(STORAGE_KEY);
    if (existingRaw) {
      const existingParsed = JSON.parse(existingRaw);
      const existingMap = (existingParsed && typeof existingParsed.activeSessionsByRoom === 'object') ? existingParsed.activeSessionsByRoom : {};
      const myMap = (appState.activeSessionsByRoom && typeof appState.activeSessionsByRoom === 'object') ? appState.activeSessionsByRoom : {};
      const mergedMap = Object.assign({}, existingMap, myMap);
      const clearedSet = new Set(appState.clearedSessionIds || []);
      Object.keys(mergedMap).forEach(rc => {
        if (!mergedMap[rc] || clearedSet.has(mergedMap[rc].id) || mergedMap[rc].status === 'cleared' || mergedMap[rc].status === 'finished') {
          delete mergedMap[rc];
        }
      });
      appState.activeSessionsByRoom = mergedMap;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  } catch (err) {
    console.warn('localStorage quota warning:', err);
  }
  if (broadcast && liveChannel) {
    liveChannel.postMessage({ type: 'STATE_UPDATED' });
  }
  updateRoomBadges();
  renderLiveResultsTable();
  updateStudentDetectedQuizBanner();
}

function loadSettings() {
  try {
    let raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      appSettings = Object.assign(appSettings, saved);
    }
  } catch (e) {}
  // คงค่าห้องสอบเฉพาะของแท็บนี้จาก sessionStorage หากมีอยู่แล้ว
  try {
    const tabRoom = sessionStorage.getItem(TAB_ROOM_STORAGE_KEY);
    if (tabRoom && tabRoom.trim()) {
      appSettings.roomCode = tabRoom.trim().toUpperCase();
    } else if (appSettings.roomCode) {
      sessionStorage.setItem(TAB_ROOM_STORAGE_KEY, String(appSettings.roomCode).toUpperCase().trim());
    }
  } catch (e) {}
  if (!appSettings.customSupabaseSaved) {
    appSettings.supabaseUrl = DEFAULT_SUPABASE_URL;
    appSettings.supabaseKey = DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  }
  // ใช้ลิงก์ Apps Script หลักโดยอัตโนมัติสำหรับผู้สอนและผู้เข้าสอบทุกคน (ยกเว้นกรณี Admin ตั้งค่าลิงก์ใหม่ไว้เองในหน้า Settings)
  if (!appSettings.customGasUrlSaved) {
    if (!appSettings.gasWebAppUrl || !appSettings.gasWebAppUrl.includes('AKfycbzSEMEiZ33E0FEhCmQmgsxueaTijfJNXDG_R_B54ix59EBRBN0TcSa3VfWSM1LbrCkE')) {
      appSettings.gasWebAppUrl = DEFAULT_GAS_WEB_APP_URL;
    }
  }
  appSettings.sheetDocUrl = 'https://docs.google.com/spreadsheets/d/1vPV2GXeJLxlCXrMkbHUSVWUZyLSDT4SnjjhxOEIALGQ/edit';
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));

  const sbUrlEl = document.getElementById('settingSupabaseUrl');
  const sbKeyEl = document.getElementById('settingSupabaseKey');
  if (sbUrlEl) sbUrlEl.value = appSettings.supabaseUrl || DEFAULT_SUPABASE_URL;
  if (sbKeyEl) sbKeyEl.value = appSettings.supabaseKey || DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  document.getElementById('settingSheetDocUrl').value = appSettings.sheetDocUrl;
  document.getElementById('settingGasWebAppUrl').value = appSettings.gasWebAppUrl;
  document.getElementById('settingGeminiKey').value = appSettings.geminiApiKey || '';
  updateDbStatusIndicator();
}

function saveAppSettings() {
  const sbUrlInput = document.getElementById('settingSupabaseUrl');
  const sbKeyInput = document.getElementById('settingSupabaseKey');
  if (sbUrlInput) appSettings.supabaseUrl = sbUrlInput.value.trim();
  if (sbKeyInput) appSettings.supabaseKey = sbKeyInput.value.trim();
  appSettings.customSupabaseSaved = true;
  cachedSupabaseClient = null;
  resetSupabaseLiveSubscriptions();

  appSettings.sheetDocUrl = document.getElementById('settingSheetDocUrl').value.trim() || 'https://docs.google.com/spreadsheets/u/0/';
  appSettings.gasWebAppUrl = document.getElementById('settingGasWebAppUrl').value.trim();
  appSettings.customGasUrlSaved = true;
  driveUploadKnownUnavailable = false;
  appSettings.geminiApiKey = document.getElementById('settingGeminiKey').value.trim();
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
  updateDbStatusIndicator();
  closeModal('settingsModal');
  showToast('บันทึกการตั้งค่า Supabase Realtime & Google Sheets เรียบร้อยแล้ว');
  ensureSupabaseLiveSubscription();
  syncAllToGoogleSheets();
}

function updateDbStatusIndicator() {
  const dot = document.getElementById('dbStatusDot');
  const txt = document.getElementById('dbStatusText');
  if (isSupabaseConfigured() && appSettings.gasWebAppUrl) {
    dot.style.background = '#22c55e';
    txt.textContent = 'Supabase + Sheets';
  } else if (isSupabaseConfigured()) {
    dot.style.background = '#10b981';
    txt.textContent = 'Supabase Live';
  } else if (appSettings.gasWebAppUrl) {
    dot.style.background = '#22c55e';
    txt.textContent = 'Google Sheets';
  } else {
    dot.style.background = '#f59e0b';
    txt.textContent = 'ตั้งค่า DB/AI';
  }
}

// ================= NAVIGATION & TABS =================
function switchTab(tabName) {
  if (tabName === 'users' && !isCurrentUserAdmin()) {
    showToast('🔒 เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่เข้าถึงหน้าจัดการผู้สอนได้');
    return;
  }
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.remove('active');
  });
  const target = document.getElementById('view-' + tabName);
  if (target) target.classList.add('active');

  const mainContainer = document.querySelector('.main-container');
  if (mainContainer) {
    mainContainer.classList.toggle('wide-view', tabName === 'live' || tabName === 'reports');
  }

  if (tabName === 'library') {
    // ป้องกันกรณีเบราว์เซอร์ (Edge/Chrome) เติมรหัสผู้สอนลงช่องค้นหาอัตโนมัติ
    const searchEl = document.getElementById('quizSearchInput');
    if (searchEl && searchEl.value && sameTrainerId(searchEl.value, getCurrentTrainerUsername()) && document.activeElement !== searchEl) {
      searchEl.value = '';
    }
    renderQuizLibrary();
  }
  if (tabName === 'live') renderLiveResultsTable();
  if (tabName === 'reports') renderReportsList();
  if (tabName === 'rooms') {
    updateRoomBadges();
    renderRoomsManagement();
  }
  if (tabName === 'users') {
    renderAdminUsersTable();
    refreshTrainerAccountsFromCloud();
  }
}

function toggleStudentPortalMode(forceStudent) {
  const isCurrentlyStudent = document.getElementById('view-student').classList.contains('active');
  const goStudent = forceStudent !== undefined ? forceStudent : !isCurrentlyStudent;

  // หากผู้เข้าสอบกด "กลับหน้าผู้สอน" แต่ยังไม่ได้ล็อกอินเป็นผู้สอน ให้แสดงหน้า Login
  if (!goStudent && (!currentTrainer || !(currentTrainer.username || currentTrainer.employeeId))) {
    showTrainerLoginGate(true);
    return;
  }

  document.getElementById('teacherNavbar').style.display = goStudent ? 'none' : 'flex';
  document.getElementById('studentNavbar').style.display = goStudent ? 'flex' : 'none';

  document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
  if (goStudent) {
    document.querySelector('.main-container')?.classList.remove('wide-view');
    document.getElementById('view-student').classList.add('active');
    document.getElementById('stuRoomInput').value = appSettings.roomCode;
    document.getElementById('studentRoomBadge').textContent = 'ROOM: ' + appSettings.roomCode;
    populateRoomsDatalist();
    updateStudentDetectedQuizBanner();
    // โหลดฐานข้อมูลรายชื่อพนักงานรอไว้เบื้องหลัง เพื่อให้พิมพ์รหัสแล้วขึ้นชื่อทันที
    loadEmployeeDirectory();
  } else {
    switchTab('live');
  }
}

// ================= UNLIMITED ROOMS MANAGEMENT =================
function ensureRoomExistsInList(roomCode, roomName = '', department = 'ทั่วไป', ownerOverride = '') {
  const code = String(roomCode || 'THANAT01').toUpperCase().trim();
  if (!code) return;
  if (!Array.isArray(appState.rooms)) {
    appState.rooms = getDefaultRooms();
  }
  const resolvedOwner = String(ownerOverride || getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME).trim();
  const exists = appState.rooms.find(r => String(r.code).toUpperCase() === code);
  if (!exists) {
    const now = new Date().toISOString();
    const newRoom = {
      code: code,
      name: roomName || `ห้องสอบ ${code}`,
      department: department || 'ทั่วไป',
      ownerEmpId: resolvedOwner,
      createdAt: now,
      updatedAt: now
    };
    appState.rooms.unshift(newRoom);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    saveRoomToSupabase(newRoom);
    if (appSettings.gasWebAppUrl) {
      callGoogleScript({ action: 'saveRoom', room: newRoom });
    }
  } else if (ownerOverride && !exists.ownerEmpId) {
    exists.ownerEmpId = String(ownerOverride).trim();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  }
}

function populateRoomsDatalist() {
  const dl = document.getElementById('availableRoomsDatalist');
  if (!dl) return;
  dl.innerHTML = (appState.rooms || []).map(rm =>
    `<option value="${escapeHtml(rm.code)}">${escapeHtml(rm.name)} (${escapeHtml(rm.department || 'ทั่วไป')})</option>`
  ).join('');
}

function updateRoomBadges() {
  const code = getTabRoomCode();
  const navRoomEl = document.getElementById('navRoomName');
  if (navRoomEl) navRoomEl.textContent = code;

  const launchRoomEl = document.getElementById('launchCurrentRoomLabel');
  if (launchRoomEl) launchRoomEl.textContent = code;

  const activeHighlight = document.getElementById('activeRoomHighlight');
  if (activeHighlight) activeHighlight.textContent = code;

  const inviteBig = document.getElementById('inviteRoomCodeBig');
  if (inviteBig) inviteBig.textContent = code;

  const liveRoomPill = document.getElementById('liveRoomPill');
  if (liveRoomPill) liveRoomPill.textContent = 'ห้อง: ' + code;

  const visibleSession = (appState.activeSession && isSessionVisibleToCurrentTrainer(appState.activeSession)) ? appState.activeSession : null;
  const activeQuiz = (visibleSession ? appState.quizzes.find(q => q.id === visibleSession.quizId) : null) || getVisibleQuizzes()[0] || null;
  const quizBadge = document.getElementById('activeRoomQuizBadge');
  if (quizBadge) {
    quizBadge.textContent = activeQuiz
      ? `(ชุดข้อสอบที่เปิดอยู่: ${activeQuiz.title})`
      : `(ยังไม่ได้เปิดชุดข้อสอบในห้องนี้)`;
  }
  const inviteQuizNameLabel = document.getElementById('inviteQuizNameLabel');
  if (inviteQuizNameLabel) {
    inviteQuizNameLabel.textContent = activeQuiz
      ? `📝 ชุดข้อสอบ: ${activeQuiz.title} (${(activeQuiz.questions || []).length} ข้อ)`
      : `📝 ยังไม่ได้เปิดชุดข้อสอบในห้องนี้`;
  }

  // สร้างลิงก์ที่ฝังชุดข้อสอบปัจจุบันให้มือถือเปิดได้ตรงชุด 100%
  const inviteUrl = buildEmbeddedStudentUrl(code);
  const urlDisplay = document.getElementById('studentDirectUrlDisplay');
  if (urlDisplay) urlDisplay.textContent = inviteUrl;
  const inviteInput = document.getElementById('inviteUrlInput');
  if (inviteInput) inviteInput.value = inviteUrl;

  const qrImg = document.getElementById('inviteQrCodeImg');
  if (qrImg) {
    // สำหรับ QR Code ใช้ลิงก์สั้นที่คมชัดสแกนติดง่ายทุกกล้องมือถือ พร้อมแนบ sid ป้องกันแคชค้างบนมือถือ
    const sidParam = (visibleSession && visibleSession.id) ? `&sid=${encodeURIComponent(visibleSession.id)}` : '';
    const shortUrl = `${window.location.origin}${window.location.pathname}?mode=student&room=${encodeURIComponent(code)}${sidParam}`;
    const qrTarget = (!isSupabaseConfigured() && !appSettings.gasWebAppUrl && inviteUrl.length <= 600) ? inviteUrl : shortUrl;
    qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&ecc=M&margin=8&data=${encodeURIComponent(qrTarget)}`;
  }

  populateRoomsDatalist();
}

function createNewRoom() {
  const codeInput = document.getElementById('newRoomCodeInput');
  const nameInput = document.getElementById('newRoomNameInput');
  const deptInput = document.getElementById('newRoomDeptInput');

  const rawCode = (codeInput.value || '').trim().toUpperCase().replace(/\s+/g, '-');
  if (!rawCode) {
    return showToast('กรุณากรอกรหัสห้องสอบ (Room Code) เช่น THANAT01 หรือ HANA-01');
  }

  const roomName = (nameInput.value || '').trim() || `ห้องสอบ ${rawCode}`;
  const dept = (deptInput.value || '').trim() || 'ทั่วไป';
  const now = new Date().toISOString();

  if (!Array.isArray(appState.rooms)) appState.rooms = getDefaultRooms();
  const existingIdx = appState.rooms.findIndex(r => String(r.code).toUpperCase() === rawCode);

  let roomObj;
  const ownerId = getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME;
  if (existingIdx !== -1) {
    appState.rooms[existingIdx].name = roomName;
    appState.rooms[existingIdx].department = dept;
    if (!appState.rooms[existingIdx].ownerEmpId) {
      appState.rooms[existingIdx].ownerEmpId = ownerId;
    }
    appState.rooms[existingIdx].updatedAt = now;
    roomObj = appState.rooms[existingIdx];
    showToast(`อัปเดตข้อมูลห้องสอบ "${rawCode}" และสลับไปใช้งานห้องนี้เรียบร้อยแล้ว!`);
  } else {
    roomObj = {
      code: rawCode,
      name: roomName,
      department: dept,
      ownerEmpId: ownerId,
      createdAt: now,
      updatedAt: now
    };
    appState.rooms.unshift(roomObj);
    showToast(`🎉 สร้างห้องสอบใหม่ "${rawCode}" และเลือกใช้งานเรียบร้อยแล้ว!`);
  }

  selectActiveRoom(rawCode, false);

  codeInput.value = '';
  nameInput.value = '';
  deptInput.value = '';

  saveRoomToSupabase(roomObj);
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({ action: 'saveRoom', room: roomObj });
  }
}

function selectActiveRoom(roomCode, notify = true) {
  const code = String(roomCode || 'THANAT01').toUpperCase().trim();
  setTabRoomCode(code, false);
  // สลับแท็บนี้ไปดูห้องที่เลือกโดยไม่ไปแก้ไขหรือทับห้องของแท็บอื่นที่กำลังเปิดสอบอยู่
  const mapSess = appState.activeSessionsByRoom?.[code] || null;
  appState.activeSession = (mapSess && isSessionVisibleToCurrentTrainer(mapSess)) ? mapSess : null;
  saveAppState(false);
  ensureSupabaseLiveSubscription();
  updateRoomBadges();
  renderRoomsManagement();
  renderQuizLibrary();
  renderLiveResultsTable();
  renderReportsList();
  if (notify) {
    showToast(`สลับแท็บนี้ไปใช้งานห้อง "${code}" เรียบร้อยแล้ว`);
  }
}

function deleteRoomByCode(roomCode) {
  const code = String(roomCode || '').toUpperCase();
  const visibleRooms = getVisibleRooms();
  if (visibleRooms.length <= 1) {
    return showToast('ต้องมีห้องสอบอย่างน้อย 1 ห้องสำหรับบัญชีของคุณ');
  }
  if (!confirm(`ต้องการลบห้องสอบ "${code}" ออกจากรายการใช่หรือไม่?`)) return;

  appState.rooms = appState.rooms.filter(r => String(r.code).toUpperCase() !== code);
  if (String(appSettings.roomCode).toUpperCase() === code) {
    const remainingVisible = getVisibleRooms();
    appSettings.roomCode = (remainingVisible[0] || appState.rooms[0])?.code || 'HANA01';
    if (appState.activeSession) {
      appState.activeSession.roomCode = appSettings.roomCode;
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
  }
  saveAppState();
  updateRoomBadges();
  renderRoomsManagement();
  deleteRoomFromSupabase(code);
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({ action: 'deleteRoom', room_code: code });
  }
  showToast(`ลบห้องสอบ ${code} เรียบร้อยแล้ว`);
}

function copyRoomSpecificLink(roomCode) {
  const inviteUrl = buildEmbeddedStudentUrl(roomCode);
  navigator.clipboard.writeText(inviteUrl).then(() => {
    showToast(`คัดลอกลิงก์เข้าห้องสอบ ${roomCode} (พร้อมชุดข้อสอบปัจจุบัน) เรียบร้อยแล้ว!`);
  });
}

function renderRoomsManagement() {
  const container = document.getElementById('roomsListContainer');
  const countEl = document.getElementById('totalRoomsCount');
  if (!container) return;

  const rooms = getVisibleRooms();
  if (countEl) countEl.textContent = rooms.length;

  const currentActive = String(appSettings.roomCode || 'THANAT01').toUpperCase();
  const isAdmin = isCurrentUserAdmin();

  if (rooms.length === 0) {
    container.innerHTML = `
      <div style="padding:36px;text-align:center;color:#64748b;grid-column:1 / -1;">
        ยังไม่มีห้องสอบของคุณ กรอกรหัสห้องสอบด้านบนแล้วกด <b>+ สร้างห้องสอบ</b> ได้เลย
      </div>`;
    return;
  }

  container.innerHTML = rooms.map(rm => {
    const isCurrent = String(rm.code).toUpperCase() === currentActive;
    const studentCount = (appState.responses || []).filter(r => String(r.roomCode || '').toUpperCase() === String(rm.code).toUpperCase()).length;

    return `
      <div class="room-card-item ${isCurrent ? 'active-room' : ''}">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
            <div>
              <span class="soc-code-pill" style="font-size:0.95rem;padding:4px 10px;background:${isCurrent ? '#1e40af' : '#e2e8f0'};color:${isCurrent ? '#fff' : '#1e293b'};">
                ${escapeHtml(rm.code)}
              </span>
              ${isCurrent ? '<span style="margin-left:6px;font-size:0.76rem;font-weight:700;color:#16a34a;">● กำลังใช้งาน</span>' : ''}
            </div>
            <span style="font-size:0.78rem;color:#64748b;background:#f1f5f9;padding:3px 8px;border-radius:6px;">
              ${escapeHtml(rm.department || 'ทั่วไป')}
            </span>
          </div>
          <div style="font-weight:700;font-size:0.98rem;color:#0f172a;margin-bottom:4px;">
            ${escapeHtml(rm.name || rm.code)}
          </div>
          <div style="font-size:0.8rem;color:#64748b;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>ผู้เข้าสอบสะสมในห้องนี้: <b>${studentCount}</b> คน</span>
            ${isAdmin && rm.ownerEmpId ? `<span style="background:#eff6ff;color:#1e40af;padding:1px 7px;border-radius:5px;font-weight:600;">👤 ${escapeHtml(rm.ownerEmpId)}</span>` : ''}
          </div>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:10px;border-top:1px solid #f1f5f9;">
          ${isCurrent
            ? `<button class="btn-primary-blue" style="padding:6px 12px;font-size:0.8rem;background:#16a34a;" onclick="openLaunchQuizModal('quiz')">🚀 เปิดชุดข้อสอบในห้องนี้</button>`
            : `<button class="btn-primary-blue" style="padding:6px 12px;font-size:0.8rem;" onclick="selectActiveRoom('${escapeHtml(rm.code)}')">✓ เลือกใช้ห้องนี้</button>`
          }
          <button class="btn-outline" style="padding:6px 10px;font-size:0.8rem;" onclick="copyRoomSpecificLink('${escapeHtml(rm.code)}')" title="คัดลอกลิงก์ห้องนี้ให้ผู้เข้าสอบ">
            🔗 ลิงก์
          </button>
          <button class="btn-outline" style="padding:6px 10px;font-size:0.8rem;color:#dc2626;margin-left:auto;" onclick="deleteRoomByCode('${escapeHtml(rm.code)}')" title="ลบห้องสอบนี้">
            🗑
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function copyStudentLink() {
  const inviteUrl = buildEmbeddedStudentUrl(appSettings.roomCode);
  navigator.clipboard.writeText(inviteUrl).then(() => {
    showToast('คัดลอกลิงก์เข้าสอบสำหรับมือถือ (พร้อมฝังชุดข้อสอบปัจจุบัน) เรียบร้อยแล้ว!');
  });
}

// ================= LIBRARY & ADD QUIZ MENU =================
function clearQuizSearchInput(shouldRender = true) {
  const inp = document.getElementById('quizSearchInput');
  const clr = document.getElementById('quizSearchClearBtn');
  if (inp) {
    inp.value = '';
    inp.setAttribute('readonly', 'readonly');
  }
  if (clr) clr.style.display = 'none';
  if (shouldRender) renderQuizLibrary();
}

function toggleAddQuizMenu(e) {
  e.stopPropagation();
  const pop = document.getElementById('addQuizPopover');
  pop.classList.toggle('open');
}

function renderQuizLibrary() {
  const container = document.getElementById('quizListContainer');
  if (!container) return;
  const searchEl = document.getElementById('quizSearchInput');
  const clearBtn = document.getElementById('quizSearchClearBtn');

  // ดักจับกรณีเบราว์เซอร์แอบ Autofill รหัสผู้สอน (เช่น 88193) ลงช่องค้นหาขณะที่ไม่ได้พิมพ์เอง
  if (searchEl && searchEl.value && document.activeElement !== searchEl && sameTrainerId(searchEl.value, getCurrentTrainerUsername())) {
    searchEl.value = '';
  }

  const keyword = (searchEl?.value || '').toLowerCase().trim();
  if (clearBtn) clearBtn.style.display = keyword ? 'inline-block' : 'none';

  const visibleQuizzes = getVisibleQuizzes();
  const isAdmin = isCurrentUserAdmin();
  const quizzes = visibleQuizzes.filter(q =>
    String(q.title || '').toLowerCase().includes(keyword) ||
    String(q.subject || '').toLowerCase().includes(keyword) ||
    String(q.shareCode || '').toLowerCase().includes(keyword) ||
    (isAdmin && String(q.createdBy || '').toLowerCase().includes(keyword))
  );

  if (quizzes.length === 0) {
    const emptyMsg = keyword
      ? `
        <div style="margin-bottom:12px;">ไม่พบชุดข้อสอบที่ตรงกับคำค้นหา "<b>${escapeHtml(keyword)}</b>"</div>
        <button type="button" class="btn-outline" onclick="clearQuizSearchInput()" style="padding:7px 14px;font-size:0.84rem;">
          🔄 ล้างคำค้นหา (แสดงชุดข้อสอบทั้งหมด ${visibleQuizzes.length} ชุด)
        </button>
      `
      : 'ยังไม่มีชุดข้อสอบของคุณ คลิกปุ่ม <b>+ Add Exam / Quiz</b> ด้านบนเพื่อสร้างข้อสอบใหม่';
    container.innerHTML = `
      <div style="padding:42px;text-align:center;color:#6b7280;">
        ${emptyMsg}
      </div>`;
    return;
  }

  container.innerHTML = quizzes.map(q => {
    const qCount = (q.questions || []).length;
    const dateStr = q.updatedAt ? new Date(q.updatedAt).toLocaleDateString('th-TH') : '-';
    const isCurrentlyLaunched = appState.activeSession?.quizId === q.id && isSessionVisibleToCurrentTrainer(appState.activeSession);
    return `
      <div class="quiz-row" style="${isCurrentlyLaunched ? 'background:#f0fdf4;' : ''}">
        <div class="quiz-info-main">
          <div class="quiz-doc-icon" style="${isCurrentlyLaunched ? 'background:#dcfce7;color:#16a34a;' : ''}">
            <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
          </div>
          <div>
            <div class="quiz-name" onclick="editExistingQuiz('${q.id}')">
              ${escapeHtml(q.title)}
              ${isCurrentlyLaunched ? '<span class="soc-code-pill" style="background:#dcfce7;color:#166534;font-size:0.74rem;margin-left:6px;">● กำลังเปิดสอบอยู่</span>' : ''}
            </div>
            <div class="quiz-meta">
              <span>${qCount} ข้อ</span>
              <span>•</span>
              <span class="soc-code-pill" style="background:#e0f2fe;color:#0369a1;">🎯 เกณฑ์ผ่าน ${q.passPercent !== undefined ? q.passPercent : 80}%</span>
              <span>•</span>
              <span>หมวด/แผนก: ${escapeHtml(q.subject || 'ทั่วไป')}</span>
              <span>•</span>
              <span class="soc-code-pill">${escapeHtml(q.shareCode || 'HANA-100000')}</span>
              ${isAdmin ? `<span>•</span><span class="soc-code-pill" style="background:#f3e8ff;color:#6b21a8;">👤 ${escapeHtml(q.createdBy || 'training')}</span>` : ''}
              <span>•</span>
              <span>อัปเดต ${dateStr}</span>
            </div>
          </div>
        </div>
        <div class="quiz-row-actions">
          <button class="btn-primary-blue" style="padding:7px 12px;font-size:0.82rem;" onclick="quickStartQuizFromLibrary('${q.id}')">
            ▶ เปิดสอบ (Launch)
          </button>
          <button class="btn-outline" style="padding:7px 12px;font-size:0.82rem;" onclick="editExistingQuiz('${q.id}')">
            ✏️ แก้ไข
          </button>
          <button class="btn-outline" style="padding:7px 12px;font-size:0.82rem;" onclick="duplicateQuiz('${q.id}')">
            📋 คัดลอก
          </button>
          <button class="btn-outline" style="padding:7px 10px;font-size:0.82rem;color:#dc2626;" onclick="deleteQuizById('${q.id}')">
            🗑
          </button>
        </div>
      </div>
    `;
  }).join('');
}

// เปิดหน้าต่างสร้างข้อสอบตามโหมดทั้ง 5
function openCreateQuizFeature(mode, existingQuiz = null) {
  const pop = document.getElementById('addQuizPopover');
  if (pop) pop.classList.remove('open');

  if (!existingQuiz && !document.getElementById('createQuizModal').classList.contains('open')) {
    builderEditingQuizId = null;
    document.getElementById('builderQuizTitle').value = '';
    document.getElementById('builderQuizSubject').value = 'HRD / ทั่วไป';
    const passEl = document.getElementById('builderQuizPassPercent');
    if (passEl) passEl.value = 80;
    builderQuestions = [];
    if (mode === 'blank') {
      addBlankQuestionToBuilder('MC', false);
    }
  }

  document.querySelectorAll('.mode-pill').forEach(btn => {
    btn.style.borderColor = '#d1d5db';
    btn.style.background = '#ffffff';
    btn.style.color = '#374151';
  });
  const activePill = document.getElementById('tabMode-' + mode);
  if (activePill) {
    activePill.style.borderColor = '#1e40af';
    activePill.style.background = '#eff6ff';
    activePill.style.color = '#1e40af';
  }

  document.querySelectorAll('.create-feature-panel').forEach(p => p.style.display = 'none');
  const panel = document.getElementById('panel-' + mode);
  if (panel) panel.style.display = 'block';

  const titles = {
    ai: '✨ Generate Questions with AI (สร้างข้อสอบด้วย AI หรือจากไฟล์)',
    extract: '📄 Extract Questions from Document (ดึงข้อสอบจากไฟล์ Word / PDF / Excel)',
    copypaste: '📋 Copy-Paste Questions (วางข้อความข้อสอบเพื่อแยกอัตโนมัติ)',
    excelcode: '📊 Import Questions from Code or Excel Template',
    blank: '✏️ สร้าง / แก้ไขชุดข้อสอบ (Exam Builder)'
  };
  document.getElementById('createModalTitle').textContent = titles[mode] || 'สร้างชุดข้อสอบ';

  renderBuilderQuestions();
  openModal('createQuizModal');
}

function editExistingQuiz(quizId) {
  const quiz = appState.quizzes.find(q => q.id === quizId);
  if (!quiz) return;
  builderEditingQuizId = quiz.id;
  document.getElementById('builderQuizTitle').value = quiz.title;
  document.getElementById('builderQuizSubject').value = quiz.subject || 'ทั่วไป';
  const passEl = document.getElementById('builderQuizPassPercent');
  if (passEl) passEl.value = quiz.passPercent !== undefined ? quiz.passPercent : 80;
  builderQuestions = JSON.parse(JSON.stringify(quiz.questions || []));
  openCreateQuizFeature('blank', quiz);
}

function duplicateQuiz(quizId) {
  const quiz = appState.quizzes.find(q => q.id === quizId);
  if (!quiz) return;
  const copy = JSON.parse(JSON.stringify(quiz));
  copy.id = 'QUIZ_' + Date.now();
  copy.title = quiz.title + ' (Copy)';
  copy.createdBy = getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME;
  copy.shareCode = 'HANA-' + Math.floor(100000 + Math.random() * 900000);
  copy.updatedAt = new Date().toISOString();
  delete copy._cloudSyncedFingerprint;
  appState.quizzes.unshift(copy);
  saveAppState();
  renderQuizLibrary();
  ensureQuizSyncedToCloud(copy, { force: true });
  showToast('คัดลอกและซิงก์ชุดข้อสอบอัตโนมัติเรียบร้อยแล้ว');
}

function deleteQuizById(quizId) {
  if (!confirm('ต้องการลบชุดข้อสอบนี้ใช่หรือไม่?')) return;
  appState.quizzes = appState.quizzes.filter(q => q.id !== quizId);
  const visQuizzes = getVisibleQuizzes();
  if (appState.activeSession && appState.activeSession.quizId === quizId) {
    if (visQuizzes.length > 0) {
      appState.activeSession.quizId = visQuizzes[0].id;
      appState.activeSession.quizTitle = visQuizzes[0].title;
    } else {
      appState.activeSession = null;
    }
  }
  saveAppState();
  renderQuizLibrary();
  deleteQuizFromSupabase(quizId);
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({ action: 'deleteQuiz', quiz_id: quizId });
  }
  showToast('ลบชุดข้อสอบเรียบร้อยแล้ว');
}

// ================= QUESTION IMAGE HELPERS & GOOGLE DRIVE AUTO-FOLDER =================
function extractDriveFileId(url) {
  if (!url) return '';
  const str = String(url).trim();
  if (str.startsWith('gd:')) return str.slice(3).trim();
  let m = str.match(/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  m = str.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  m = str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return '';
}

function getDisplayImageUrl(url) {
  if (!url) return '';
  const str = String(url).trim();
  if (localImageDataUrlCache[str]) return localImageDataUrlCache[str];
  if (str.startsWith('data:image/')) return str;
  const driveId = extractDriveFileId(str);
  if (driveId) {
    if (localImageDataUrlCache[driveId]) return localImageDataUrlCache[driveId];
    // ใช้ Google Drive Thumbnail API เป็น URL หลัก (รองรับมือถือ iOS Safari / Android / LINE Browser เสถียรกว่า lh3)
    return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200`;
  }
  return str;
}

async function handleQuestionImageError(imgEl) {
  if (!imgEl) return;
  const stage = Number(imgEl.dataset.fallbackStage || '0');
  const orig = imgEl.getAttribute('data-orig-url') || imgEl.src || '';
  const driveId = extractDriveFileId(orig);

  // ขั้นที่ 1: ลองโหลดผ่าน lh3.googleusercontent.com
  if (stage === 0 && driveId) {
    imgEl.dataset.fallbackStage = '1';
    imgEl.src = `https://lh3.googleusercontent.com/d/${driveId}=w1200`;
    return;
  }

  // ขั้นที่ 2: ดึง Base64 ตรงจาก Google Apps Script (ข้ามข้อจำกัดคุกกี้/ITP บนมือถือ 100%)
  if (stage <= 1 && driveId && appSettings.gasWebAppUrl) {
    imgEl.dataset.fallbackStage = '2';
    if (localImageDataUrlCache[driveId]) {
      imgEl.src = localImageDataUrlCache[driveId];
      return;
    }
    try {
      const res = await callGoogleScript({ action: 'getImageBase64', file_id: driveId });
      if (res && res.status === 'ok' && res.dataUrl) {
        localImageDataUrlCache[driveId] = res.dataUrl;
        localImageDataUrlCache[orig] = res.dataUrl;
        imgEl.src = res.dataUrl;
        return;
      }
    } catch (e) {
      console.warn('Apps Script image proxy failed:', e);
    }
  }

  // ขั้นที่ 3: แสดงปุ่มโหลดรูปใหม่หากเน็ตมือถือช้าหรือหลุด
  if (stage < 3) {
    imgEl.dataset.fallbackStage = '3';
    if (!imgEl.parentElement?.querySelector('.img-retry-btn')) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn-outline img-retry-btn';
      retryBtn.style.cssText = 'margin-top:8px;font-size:0.8rem;padding:6px 12px;';
      retryBtn.textContent = '🔄 โหลดรูปภาพอีกครั้ง';
      retryBtn.onclick = () => {
        imgEl.dataset.fallbackStage = '0';
        imgEl.style.display = '';
        retryBtn.remove();
        imgEl.src = getDisplayImageUrl(orig) + (getDisplayImageUrl(orig).includes('?') ? '&' : '?') + 't=' + Date.now();
      };
      imgEl.style.display = 'none';
      imgEl.parentElement?.appendChild(retryBtn);
    }
  }
}

function openImageLightbox(src) {
  const img = document.getElementById('lightboxPreviewImg');
  if (!img || !src) return;
  img.removeAttribute('data-fallback-stage');
  img.style.display = '';
  img.parentElement?.querySelector('.img-retry-btn')?.remove();
  img.setAttribute('data-orig-url', src);
  img.setAttribute('referrerpolicy', 'no-referrer');
  img.onerror = () => handleQuestionImageError(img);
  img.src = getDisplayImageUrl(src);
  openModal('imageLightboxModal');
}

function compressImageFileToDataUrl(file, maxWidth = 1000, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => resolve({ dataUrl: ev.target.result, mimeType: file.type || 'image/jpeg' });
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        // บีบอัดเป็น JPEG เสมอเพื่อลดขนาดไฟล์ (~60-120KB) ให้อัปโหลดขึ้น Google Drive และโหลดบนมือถือได้รวดเร็วไม่ค้าง
        const outMime = 'image/jpeg';
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl, mimeType: outMime });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// ================= QUESTION BUILDER UI =================
function addBlankQuestionToBuilder(type = 'MC', shouldRender = true) {
  const newQ = {
    id: 'Q_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    type: type,
    text: '',
    options: type === 'MC' ? ['A. ตัวเลือกที่ 1', 'B. ตัวเลือกที่ 2', 'C. ตัวเลือกที่ 3', 'D. ตัวเลือกที่ 4']
      : (type === 'TF' ? ['True', 'False'] : []),
    correctAnswer: type === 'MC' ? 'A' : (type === 'TF' ? 'True' : ''),
    explanation: '',
    points: 1,
    imageUrl: ''
  };
  builderQuestions.push(newQ);
  if (shouldRender) renderBuilderQuestions();
}

function renderBuilderQuestions() {
  const listEl = document.getElementById('builderQuestionsList');
  const countEl = document.getElementById('builderQuestionCount');
  countEl.textContent = builderQuestions.length;

  if (builderQuestions.length === 0) {
    listEl.innerHTML = `
      <div style="padding:24px;text-align:center;color:#64748b;background:#f8fafc;border-radius:10px;border:1px dashed #cbd5e1;">
        ยังไม่มีข้อสอบในรายการ สามารถอัปโหลดไฟล์ Word / PDF / Excel, ใช้ AI สร้าง หรือกดปุ่ม <b>+ เพิ่มข้อปรนัย (MC)</b> ด้านบนได้เลย
      </div>`;
    return;
  }

  listEl.innerHTML = builderQuestions.map((q, idx) => {
    let optionsHtml = '';
    if (q.type === 'MC') {
      const mcOptions = Array.isArray(q.options) && q.options.length >= 2 ? q.options : ['A. ตัวเลือก 1', 'B. ตัวเลือก 2'];
      const optImages = Array.isArray(q.optionImages) ? q.optionImages : [];
      const canRemove = mcOptions.length > 2;
      optionsHtml = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
          ${mcOptions.map((opt, oIdx) => {
            const letter = getChoiceLetter(oIdx);
            const isChecked = String(q.correctAnswer).toUpperCase() === letter;
            const rawOptImg = optImages[oIdx] || '';
            const dispOptImg = rawOptImg ? getDisplayImageUrl(rawOptImg) : '';
            return `
              <div class="mc-choice-wrap">
                <div class="mc-choice-row">
                  <input type="radio" name="correct_${idx}" ${isChecked ? 'checked' : ''}
                    onchange="updateBuilderQuestion(${idx}, 'correctAnswer', '${letter}')" title="ตั้งเป็นข้อที่ถูกต้อง" />
                  <span style="font-weight:700;font-size:0.88rem;width:20px;">${letter}.</span>
                  <input type="text" class="form-input" style="padding:6px 8px;font-size:0.9rem;border:none;background:transparent;"
                    placeholder="พิมพ์ตัวเลือก ${letter}..."
                    value="${escapeHtml(stripChoicePrefix(opt))}"
                    onfocus="clearDefaultBuilderOptionOnFocus(${idx}, ${oIdx}, this)"
                    onclick="clearDefaultBuilderOptionOnFocus(${idx}, ${oIdx}, this)"
                    oninput="updateBuilderOption(${idx}, ${oIdx}, this.value)" />
                  <label class="mc-choice-img-btn" title="เพิ่ม/เปลี่ยนรูปภาพในตัวเลือก ${letter}">
                    📷${rawOptImg ? '' : ' รูป'}
                    <input type="file" accept="image/*" style="display:none;" onchange="handleBuilderOptionImageUpload(${idx}, ${oIdx}, event)" />
                  </label>
                  <button type="button" class="mc-choice-remove-btn"
                    ${canRemove ? '' : 'disabled'}
                    onclick="removeBuilderOption(${idx}, ${oIdx})"
                    title="${canRemove ? 'ตัดตัวเลือกนี้ออก (เหลืออย่างน้อย 2 ตัวเลือก)' : 'ต้องมีอย่างน้อย 2 ตัวเลือก'}">✕</button>
                </div>
                ${rawOptImg ? `
                  <div class="mc-choice-img-preview">
                    <img src="${escapeHtml(dispOptImg)}" data-orig-url="${escapeHtml(rawOptImg)}" referrerpolicy="no-referrer" onerror="handleQuestionImageError(this)"
                      class="mc-choice-thumb" onclick="openImageLightbox('${escapeHtml(rawOptImg)}')" title="คลิกเพื่อดูรูปตัวเลือก ${letter}" />
                    <span style="font-size:0.74rem;color:#0369a1;font-weight:600;flex:1;">รูปตัวเลือก ${letter}</span>
                    <button type="button" class="btn-outline" style="padding:2px 6px;font-size:0.72rem;color:#dc2626;" onclick="removeBuilderOptionImage(${idx}, ${oIdx})" title="ลบรูปตัวเลือก ${letter}">🗑</button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
        ${mcOptions.length < 26 ? `
          <div style="margin-top:8px;">
            <button type="button" class="btn-outline" style="padding:4px 10px;font-size:0.76rem;color:#0284c7;border-color:#bae6fd;" onclick="addBuilderOption(${idx})">
              + เพิ่มตัวเลือก (${getChoiceLetter(mcOptions.length)})
            </button>
          </div>
        ` : ''}
      `;
    } else if (q.type === 'TF') {
      optionsHtml = `
        <div style="display:flex;gap:16px;margin-top:10px;">
          <label style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:0.9rem;">
            <input type="radio" name="correct_${idx}" ${String(q.correctAnswer).toLowerCase() === 'true' ? 'checked' : ''}
              onchange="updateBuilderQuestion(${idx}, 'correctAnswer', 'True')" /> True (ถูก)
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:0.9rem;">
            <input type="radio" name="correct_${idx}" ${String(q.correctAnswer).toLowerCase() === 'false' ? 'checked' : ''}
              onchange="updateBuilderQuestion(${idx}, 'correctAnswer', 'False')" /> False (ผิด)
          </label>
        </div>
      `;
    } else {
      optionsHtml = `
        <div style="margin-top:10px;">
          <label style="font-size:0.8rem;font-weight:600;color:#166534;">คำตอบที่ถูกต้อง (Short Answer Key):</label>
          <input type="text" class="form-input" style="padding:7px 10px;font-size:0.88rem;margin-top:4px;"
            placeholder="เช่น โอห์ม หรือคำตอบสั้นๆ"
            value="${escapeHtml(q.correctAnswer || '')}"
            oninput="updateBuilderQuestion(${idx}, 'correctAnswer', this.value)" />
        </div>
      `;
    }

    const imgUrl = q.imageUrl ? getDisplayImageUrl(q.imageUrl) : '';
    const isDriveImg = imgUrl && (imgUrl.includes('googleusercontent.com') || imgUrl.includes('drive.google.com'));
    const imageRowHtml = q.imageUrl ? `
      <div class="q-image-row">
        <div class="q-image-preview-wrap">
          <img src="${escapeHtml(imgUrl)}" data-orig-url="${escapeHtml(q.imageUrl)}" referrerpolicy="no-referrer" onerror="handleQuestionImageError(this)"
            class="q-image-thumb" onclick="openImageLightbox('${escapeHtml(q.imageUrl)}')" title="คลิกเพื่อดูภาพขนาดเต็ม" />
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${q._uploadingDrive
                ? '<span class="q-image-badge uploading">⏳ กำลังอัปโหลดขึ้น Google Drive...</span>'
                : (isDriveImg
                  ? '<span class="q-image-badge drive">☁️ บันทึกบน Google Drive แล้ว</span>'
                  : '<span class="q-image-badge local">🖼️ แนบรูปภาพแล้ว</span>')}
              ${q.imageFolderUrl ? `<a href="${escapeHtml(q.imageFolderUrl)}" target="_blank" style="font-size:0.74rem;color:#0284c7;text-decoration:underline;">เปิดโฟลเดอร์ Drive ↗</a>` : ''}
            </div>
            <span style="font-size:0.74rem;color:#64748b;">คลิกที่รูปเพื่อดูขนาดใหญ่</span>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <label class="btn-outline" style="padding:5px 10px;font-size:0.78rem;cursor:pointer;">
            🔄 เปลี่ยนรูป
            <input type="file" accept="image/*" style="display:none;" onchange="handleBuilderQuestionImageUpload(${idx}, event)" />
          </label>
          <button type="button" class="btn-outline" style="padding:5px 10px;font-size:0.78rem;color:#dc2626;" onclick="removeBuilderQuestionImage(${idx})">
            🗑 ลบรูป
          </button>
        </div>
      </div>
    ` : `
      <div class="q-image-row">
        <div style="font-size:0.8rem;color:#64748b;">
          🖼️ รูปภาพประกอบข้อที่ ${idx + 1} (เก็บลงโฟลเดอร์ตามชื่อข้อสอบใน Google Drive อัตโนมัติ)
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <label class="btn-outline" style="padding:5px 10px;font-size:0.78rem;cursor:pointer;border-color:#93c5fd;color:#1e40af;background:#eff6ff;">
            📷 เพิ่มรูปภาพ
            <input type="file" accept="image/*" style="display:none;" onchange="handleBuilderQuestionImageUpload(${idx}, event)" />
          </label>
          <button type="button" class="btn-outline" style="padding:5px 10px;font-size:0.78rem;" onclick="promptQuestionImageUrl(${idx})">
            🔗 วางลิงก์รูป
          </button>
        </div>
      </div>
    `;

    return `
      <div class="q-builder-card" onpaste="handleBuilderQuestionPasteImage(${idx}, event)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="soc-code-pill" style="background:#1e40af;color:#fff;">ข้อที่ ${idx + 1}</span>
            <select class="form-select" style="width:auto;padding:4px 10px;font-size:0.82rem;"
              onchange="changeBuilderQuestionType(${idx}, this.value)">
              <option value="MC" ${q.type === 'MC' ? 'selected' : ''}>Multiple Choice (ปรนัย)</option>
              <option value="TF" ${q.type === 'TF' ? 'selected' : ''}>True / False (ถูก-ผิด)</option>
              <option value="SA" ${q.type === 'SA' ? 'selected' : ''}>Short Answer (เติมคำ)</option>
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <label class="btn-outline" style="padding:4px 10px;font-size:0.78rem;cursor:pointer;border-color:#93c5fd;color:#1e40af;background:#eff6ff;" title="อัปโหลดรูปภาพลง Google Drive โฟลเดอร์ตามชื่อข้อสอบอัตโนมัติ (หรือกด Ctrl+V วางรูปได้)">
              📷 ${q.imageUrl ? 'เปลี่ยนรูป' : 'เพิ่มรูป'}
              <input type="file" accept="image/*" style="display:none;" onchange="handleBuilderQuestionImageUpload(${idx}, event)" />
            </label>
            <button class="btn-outline" style="padding:4px 8px;font-size:0.78rem;color:#dc2626;" onclick="removeBuilderQuestion(${idx})">
              ลบข้อนี้
            </button>
          </div>
        </div>
        <input type="text" class="form-input" placeholder="พิมพ์โจทย์คำถามข้อที่ ${idx + 1}... (สามารถกด Ctrl+V วางรูปภาพข้อนี้ได้)"
          value="${escapeHtml(q.text)}"
          oninput="updateBuilderQuestion(${idx}, 'text', this.value)" />
        ${imageRowHtml}
        ${optionsHtml}
      </div>
    `;
  }).join('');
}

function handleBuilderQuestionPasteImage(idx, event) {
  const items = event.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i++) {
    if (items[i].type && items[i].type.startsWith('image/')) {
      const file = items[i].getAsFile();
      if (file) {
        event.preventDefault();
        handleBuilderQuestionImageUpload(idx, { target: { files: [file] } });
        return;
      }
    }
  }
}

async function handleBuilderQuestionImageUpload(idx, event) {
  const file = event.target.files?.[0];
  if (!file || !builderQuestions[idx]) return;

  const quizTitle = (document.getElementById('builderQuizTitle')?.value || '').trim() || 'ชุดข้อสอบออนไลน์';

  try {
    const { dataUrl, mimeType } = await compressImageFileToDataUrl(file, 1100, 0.84);
    builderQuestions[idx].imageUrl = dataUrl;
    builderQuestions[idx]._uploadingDrive = Boolean(isSupabaseConfigured() || appSettings.gasWebAppUrl);
    renderBuilderQuestions();

    if (isSupabaseConfigured()) {
      showToast(`⏳ กำลังอัปโหลดรูปข้อที่ ${idx + 1} ขึ้น Supabase Storage ความเร็วสูง...`);
      const sbImgUrl = await uploadDataUrlToSupabaseStorage(dataUrl, quizTitle, `Q${idx + 1}`, mimeType);
      if (builderQuestions[idx]) {
        builderQuestions[idx]._uploadingDrive = false;
        if (sbImgUrl) {
          builderQuestions[idx].imageUrl = sbImgUrl;
          localImageDataUrlCache[sbImgUrl] = dataUrl;
          renderBuilderQuestions();
          showToast(`⚡ อัปโหลดรูปข้อที่ ${idx + 1} ขึ้น Supabase Storage สำเร็จ!`);
          // สำรองรูปลงโฟลเดอร์ Google Drive เบื้องหลังโดยไม่บล็อกผู้สอน
          if (appSettings.gasWebAppUrl && !driveUploadKnownUnavailable) {
            callGoogleScript({
              action: 'uploadQuestionImage',
              quizTitle: quizTitle,
              questionNum: idx + 1,
              fileName: `Q${idx + 1}_${file.name}`,
              mimeType: mimeType,
              base64Data: dataUrl,
              rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
            }).catch(() => {});
          }
          return;
        }
      }
    }

    if (appSettings.gasWebAppUrl) {
      showToast(`⏳ กำลังอัปโหลดรูปข้อที่ ${idx + 1} ไปยังโฟลเดอร์ "${quizTitle}" ใน Google Drive...`);
      const res = await callGoogleScript({
        action: 'uploadQuestionImage',
        quizTitle: quizTitle,
        questionNum: idx + 1,
        fileName: `Q${idx + 1}_${file.name}`,
        mimeType: mimeType,
        base64Data: dataUrl,
        rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
      });

      if (builderQuestions[idx]) {
        builderQuestions[idx]._uploadingDrive = false;
        if (res && res.status === 'ok' && res.imageUrl) {
          builderQuestions[idx].imageUrl = res.imageUrl;
          builderQuestions[idx].imageDriveFileId = res.fileId;
          builderQuestions[idx].imageFolderUrl = res.folderUrl || DRIVE_IMAGES_ROOT_FOLDER_URL;
          localImageDataUrlCache[res.imageUrl] = dataUrl;
          localImageDataUrlCache[res.fileId] = dataUrl;
          renderBuilderQuestions();
          showToast(`☁️ อัปโหลดรูปข้อที่ ${idx + 1} ลงโฟลเดอร์ "${res.folderName || quizTitle}" ใน Google Drive สำเร็จ!`);
        } else {
          renderBuilderQuestions();
          showToast(`🖼️ แนบรูปข้อที่ ${idx + 1} ไว้ในเครื่องแล้ว (กรุณาอัปเดตและ Deploy โค้ด Code.gs ใน Apps Script เพื่อให้ซิงค์เข้า Google Drive อัตโนมัติ)`);
        }
      }
    } else {
      showToast(`🖼️ แนบรูปภาพประกอบข้อที่ ${idx + 1} เรียบร้อยแล้ว`);
    }
  } catch (err) {
    console.error(err);
    if (builderQuestions[idx]) builderQuestions[idx]._uploadingDrive = false;
    renderBuilderQuestions();
    showToast('ไม่สามารถอ่านไฟล์รูปภาพได้: ' + err.message);
  }
}

function promptQuestionImageUrl(idx) {
  if (!builderQuestions[idx]) return;
  const url = prompt('วางลิงก์รูปภาพ (เช่น ลิงก์แชร์จาก Google Drive หรือ URL รูปภาพ):', builderQuestions[idx].imageUrl || '');
  if (url === null) return;
  builderQuestions[idx].imageUrl = url.trim();
  renderBuilderQuestions();
}

function removeBuilderQuestionImage(idx) {
  if (!builderQuestions[idx]) return;
  builderQuestions[idx].imageUrl = '';
  builderQuestions[idx].imageDriveFileId = '';
  builderQuestions[idx].imageFolderUrl = '';
  renderBuilderQuestions();
}

function updateBuilderQuestion(idx, field, val) {
  if (!builderQuestions[idx]) return;
  builderQuestions[idx][field] = val;
}

function updateBuilderOption(qIdx, optIdx, val) {
  if (!builderQuestions[qIdx]) return;
  const letter = getChoiceLetter(optIdx);
  builderQuestions[qIdx].options[optIdx] = `${letter}. ${val}`;
}

function clearDefaultBuilderOptionOnFocus(qIdx, optIdx, inputEl) {
  if (!inputEl) return;
  if (isDefaultPlaceholderOptionText(inputEl.value)) {
    inputEl.value = '';
    updateBuilderOption(qIdx, optIdx, '');
  }
}

function removeBuilderOption(qIdx, optIdx) {
  const q = builderQuestions[qIdx];
  if (!q || !Array.isArray(q.options) || q.options.length <= 2) {
    return showToast('ข้อสอบปรนัยต้องมีอย่างน้อย 2 ตัวเลือก');
  }
  const curChar = String(q.correctAnswer || 'A').toUpperCase().charCodeAt(0);
  const curCorrectIdx = (curChar >= 65 && curChar <= 90) ? (curChar - 65) : 0;

  q.options.splice(optIdx, 1);
  if (Array.isArray(q.optionImages)) {
    q.optionImages.splice(optIdx, 1);
  }
  // จัดตัวอักษร A, B, C, ... ใหม่ให้ต่อเนื่องหลังตัดตัวเลือกออก
  q.options = q.options.map((opt, i) => `${getChoiceLetter(i)}. ${stripChoicePrefix(opt)}`);

  if (curCorrectIdx === optIdx) {
    q.correctAnswer = 'A';
  } else if (curCorrectIdx > optIdx) {
    q.correctAnswer = getChoiceLetter(curCorrectIdx - 1);
  }
  renderBuilderQuestions();
}

function addBuilderOption(qIdx) {
  const q = builderQuestions[qIdx];
  if (!q || !Array.isArray(q.options) || q.options.length >= 26) return;
  const nextLetter = getChoiceLetter(q.options.length);
  q.options.push(`${nextLetter}. ตัวเลือกที่ ${q.options.length + 1}`);
  if (Array.isArray(q.optionImages)) {
    q.optionImages.push('');
  }
  renderBuilderQuestions();
}

async function handleBuilderOptionImageUpload(qIdx, optIdx, event) {
  const file = event.target.files?.[0];
  const q = builderQuestions[qIdx];
  if (!file || !q) return;
  const quizTitle = (document.getElementById('builderQuizTitle')?.value || '').trim() || 'ชุดข้อสอบออนไลน์';
  const letter = getChoiceLetter(optIdx);

  try {
    let { dataUrl, mimeType } = await compressImageFileToDataUrl(file, 360, 0.75);
    if (dataUrl.length > 10800) {
      dataUrl = await compactDataUrlMaxChars(dataUrl, 330, 10500);
    }
    if (!Array.isArray(q.optionImages)) q.optionImages = [];
    q.optionImages[optIdx] = dataUrl;
    // หากข้อความในตัวเลือกยังเป็นคำเริ่มต้น "ตัวเลือก 1" / "ตัวเลือกที่ 1" ให้ล้างออกอัตโนมัติเมื่อแนบรูปคำตอบ
    if (Array.isArray(q.options) && isDefaultPlaceholderOptionText(q.options[optIdx])) {
      q.options[optIdx] = `${letter}. `;
    }
    const shouldTryCloud = Boolean(isSupabaseConfigured() || (appSettings.gasWebAppUrl && !driveUploadKnownUnavailable));
    q._uploadingOptionCount = (q._uploadingOptionCount || 0) + (shouldTryCloud ? 1 : 0);
    renderBuilderQuestions();

    if (isSupabaseConfigured()) {
      const sbOptUrl = await uploadDataUrlToSupabaseStorage(dataUrl, quizTitle, `Q${qIdx + 1}_Opt${letter}`, mimeType);
      if (builderQuestions[qIdx]) {
        builderQuestions[qIdx]._uploadingOptionCount = Math.max(0, (builderQuestions[qIdx]._uploadingOptionCount || 1) - 1);
      }
      if (sbOptUrl && builderQuestions[qIdx]) {
        if (!Array.isArray(builderQuestions[qIdx].optionImages)) builderQuestions[qIdx].optionImages = [];
        builderQuestions[qIdx].optionImages[optIdx] = sbOptUrl;
        localImageDataUrlCache[sbOptUrl] = dataUrl;
        renderBuilderQuestions();
        showToast(`⚡ อัปโหลดรูปตัวเลือก ${letter} ข้อที่ ${qIdx + 1} ขึ้น Supabase สำเร็จ!`);
        if (appSettings.gasWebAppUrl && !driveUploadKnownUnavailable) {
          callGoogleScript({
            action: 'uploadQuestionImage',
            quizTitle: quizTitle,
            questionNum: `${qIdx + 1}_Opt${letter}`,
            fileName: `Q${qIdx + 1}_Opt${letter}_${file.name}`,
            mimeType: mimeType,
            base64Data: dataUrl,
            rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
          }).catch(() => {});
        }
        return;
      }
    }

    const shouldTryDrive = Boolean(appSettings.gasWebAppUrl && !driveUploadKnownUnavailable);
    if (shouldTryDrive) {
      showToast(`⏳ กำลังอัปโหลดรูปตัวเลือก ${letter} ข้อที่ ${qIdx + 1}...`);
      const res = await callGoogleScript({
        action: 'uploadQuestionImage',
        quizTitle: quizTitle,
        questionNum: `${qIdx + 1}_Opt${letter}`,
        fileName: `Q${qIdx + 1}_Opt${letter}_${file.name}`,
        mimeType: mimeType,
        base64Data: dataUrl,
        rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
      });
      if (builderQuestions[qIdx]) {
        builderQuestions[qIdx]._uploadingOptionCount = Math.max(0, (builderQuestions[qIdx]._uploadingOptionCount || 1) - 1);
      }
      if (res && res.status === 'ok' && res.imageUrl && builderQuestions[qIdx]) {
        if (!Array.isArray(builderQuestions[qIdx].optionImages)) builderQuestions[qIdx].optionImages = [];
        builderQuestions[qIdx].optionImages[optIdx] = res.imageUrl;
        localImageDataUrlCache[res.imageUrl] = dataUrl;
        if (res.fileId) localImageDataUrlCache[res.fileId] = dataUrl;
        renderBuilderQuestions();
        showToast(`☁️ อัปโหลดรูปตัวเลือก ${letter} ข้อที่ ${qIdx + 1} สำเร็จ!`);
      } else {
        driveUploadKnownUnavailable = true;
        showToast(`🖼️ แนบรูปตัวเลือก ${letter} ข้อที่ ${qIdx + 1} เรียบร้อยแล้ว`);
      }
    } else {
      showToast(`🖼️ แนบรูปตัวเลือก ${letter} ข้อที่ ${qIdx + 1} เรียบร้อยแล้ว`);
    }
  } catch (err) {
    console.error(err);
    if (builderQuestions[qIdx]) {
      builderQuestions[qIdx]._uploadingOptionCount = Math.max(0, (builderQuestions[qIdx]._uploadingOptionCount || 1) - 1);
    }
    showToast('ไม่สามารถอ่านไฟล์รูปภาพตัวเลือกได้: ' + err.message);
  }
}

function removeBuilderOptionImage(qIdx, optIdx) {
  const q = builderQuestions[qIdx];
  if (!q || !Array.isArray(q.optionImages)) return;
  q.optionImages[optIdx] = '';
  renderBuilderQuestions();
}

function changeBuilderQuestionType(idx, newType) {
  const q = builderQuestions[idx];
  if (!q) return;
  q.type = newType;
  if (newType === 'MC') {
    q.options = ['A. ตัวเลือก 1', 'B. ตัวเลือก 2', 'C. ตัวเลือก 3', 'D. ตัวเลือก 4'];
    q.correctAnswer = 'A';
  } else if (newType === 'TF') {
    q.options = ['True', 'False'];
    q.correctAnswer = 'True';
  } else {
    q.options = [];
    q.correctAnswer = '';
  }
  renderBuilderQuestions();
}

function removeBuilderQuestion(idx) {
  builderQuestions.splice(idx, 1);
  renderBuilderQuestions();
}

const SEED_DEMO_QUIZ_IDS = new Set(['QUIZ_HANA_ORIENT_25', 'QUIZ_THAI_ELEC_02']);
const inFlightQuizSyncPromises = {};
let autoSyncBatchRunning = false;
let driveUploadKnownUnavailable = false;

function compactDataUrlMaxChars(dataUrl, startMaxSide = 330, maxChars = 10500) {
  return new Promise((resolve) => {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/') || dataUrl.length <= maxChars) {
      return resolve(dataUrl);
    }
    const img = new Image();
    img.onload = () => {
      const attempts = [
        { side: startMaxSide, q: 0.72 },
        { side: 280, q: 0.66 },
        { side: 240, q: 0.60 },
        { side: 200, q: 0.55 }
      ];
      let best = dataUrl;
      for (const att of attempts) {
        let w = img.width || att.side;
        let h = img.height || att.side;
        if (w > att.side || h > att.side) {
          if (w >= h) {
            h = Math.max(1, Math.round((h * att.side) / w));
            w = att.side;
          } else {
            w = Math.max(1, Math.round((w * att.side) / h));
            h = att.side;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        best = canvas.toDataURL('image/jpeg', att.q);
        if (best.length <= maxChars) {
          return resolve(best);
        }
      }
      resolve(best);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function compactAllPendingOptionImagesInQuiz(quizObj) {
  if (!quizObj || !Array.isArray(quizObj.questions)) return false;
  let changed = false;
  for (const q of quizObj.questions) {
    if (!q) continue;
    if (typeof q.imageUrl === 'string' && q.imageUrl.startsWith('data:image/') && q.imageUrl.length > 42000) {
      const compactedQ = await compactDataUrlMaxChars(q.imageUrl, 680, 40000);
      if (compactedQ && compactedQ !== q.imageUrl) {
        q.imageUrl = compactedQ;
        changed = true;
      }
    }
    if (Array.isArray(q.optionImages)) {
      for (let oi = 0; oi < q.optionImages.length; oi++) {
        const raw = q.optionImages[oi];
        if (typeof raw === 'string' && raw.startsWith('data:image/') && raw.length > 10800) {
          const compacted = await compactDataUrlMaxChars(raw, 330, 10500);
          if (compacted && compacted !== raw) {
            q.optionImages[oi] = compacted;
            changed = true;
          }
        }
      }
    }
  }
  return changed;
}

function canCurrentTrainerAutoSyncQuiz(quiz) {
  if (!quiz || !currentTrainer || !(currentTrainer.username || currentTrainer.employeeId)) return false;
  if (isCurrentUserAdmin()) return true;
  return sameTrainerId(quiz.createdBy, getCurrentTrainerUsername());
}

function inspectQuizSyncHealth(quiz) {
  const qs = Array.isArray(quiz?.questions) ? quiz.questions : [];
  let imageCount = 0;
  let optionImageCount = 0;
  let pendingBase64Count = 0;
  qs.forEach(q => {
    if (!q) return;
    if (typeof q.imageUrl === 'string' && q.imageUrl.trim()) {
      imageCount++;
      if (q.imageUrl.startsWith('data:image/')) pendingBase64Count++;
    }
    if (Array.isArray(q.optionImages)) {
      q.optionImages.forEach(oImg => {
        if (typeof oImg === 'string' && oImg.trim()) {
          optionImageCount++;
          if (oImg.startsWith('data:image/')) pendingBase64Count++;
        }
      });
    }
  });
  const rawTitle = String(quiz?.title || '').trim();
  const hasLegacyPrefix = /^(?:Exam|Quiz)[\s_-]+/i.test(rawTitle);
  const updatedMs = Date.parse(quiz?.updatedAt || quiz?.createdAt || '') || 0;
  return {
    questionCount: qs.length,
    imageCount,
    optionImageCount,
    totalMediaCount: imageCount + optionImageCount,
    pendingBase64Count,
    hasLegacyPrefix,
    updatedMs
  };
}

function computeQuizSyncFingerprint(quiz) {
  if (!quiz) return '';
  const cleanTitle = String(quiz.title || '').trim().replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim();
  const qs = Array.isArray(quiz.questions) ? quiz.questions : [];
  const mediaSig = (u) => {
    if (!u || typeof u !== 'string') return '';
    const t = u.trim();
    if (!t) return '';
    if (t.startsWith('data:image/')) return `B64_${t.length}_${t.slice(-24)}`;
    return t;
  };
  const qSig = qs.map(q => {
    if (!q) return '';
    const imgSig = mediaSig(q.imageUrl);
    const optImgSig = Array.isArray(q.optionImages)
      ? q.optionImages.map(mediaSig).join('~')
      : '';
    const optSig = Array.isArray(q.options) ? q.options.join('|') : '';
    const ansSig = Array.isArray(q.correctAnswer) ? q.correctAnswer.join(',') : String(q.correctAnswer ?? '');
    return `${q.type}:${String(q.text || '').length}:${optSig}:${ansSig}:${imgSig}:${optImgSig}`;
  }).join(';;');
  return `${quiz.id}::${cleanTitle}::${quiz.subject || ''}::${quiz.passPercent ?? 80}::${quiz.createdBy || ''}::${qs.length}::${qSig}`;
}

async function ensureQuizSyncedToCloud(quiz, opts = {}) {
  const { onProgress = null, force = false } = opts;
  if (!quiz || !quiz.id) return null;

  // ตัดคำนำหน้า Quiz_ / Exam_ ออกจากชื่อข้อสอบอัตโนมัติสำหรับผู้สอนทุกคน
  const rawTitle = String(quiz.title || '').trim();
  const cleanTitle = rawTitle.replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || rawTitle;
  if (cleanTitle && cleanTitle !== quiz.title) {
    quiz.title = cleanTitle;
    if (appState.activeSession && appState.activeSession.quizId === quiz.id) {
      appState.activeSession.quizTitle = cleanTitle;
    }
  }

  // ย่อรูปตัวเลือกที่ยังเป็น Base64 ขนาดใหญ่ให้กะทัดรัดก่อนเช็กลายนิ้วมือ/ซิงก์
  const compactedChanged = await compactAllPendingOptionImagesInQuiz(quiz);
  if (compactedChanged) {
    saveAppState(false);
  }

  if (!isSupabaseConfigured() && !appSettings.gasWebAppUrl) return { status: 'local_only' };

  const health = inspectQuizSyncHealth(quiz);
  const currentFp = computeQuizSyncFingerprint(quiz);
  if (!force && !health.hasLegacyPrefix && quiz._cloudSyncedFingerprint === currentFp) {
    return { status: 'already_synced' };
  }

  if (inFlightQuizSyncPromises[quiz.id]) {
    return await inFlightQuizSyncPromises[quiz.id];
  }

  inFlightQuizSyncPromises[quiz.id] = (async () => {
    try {
      // 1) อัปโหลดรูปภาพ Base64 ที่ยังค้างอยู่ขึ้น Supabase Storage (ความเร็วสูง โหลดบนมือถือทันที) ก่อนบันทึก
      let upStats = { uploaded: 0, failed: 0 };
      if (isSupabaseConfigured()) {
        upStats = await uploadAllPendingQuizImagesToSupabase(quiz, onProgress);
        const sbSaved = await saveQuizToSupabase(quiz);
        if (sbSaved) {
          quiz._cloudSyncedFingerprint = computeQuizSyncFingerprint(quiz);
          saveAppState(false);
          renderQuizLibrary();
          // สั่งให้ Apps Script ดึงชุดข้อสอบและสร้างแท็บ <ชื่อข้อสอบ> ใน Google Sheet เบื้องหลังโดยไม่หน่วงหน้าเว็บ!
          triggerAppsScriptSyncFromSupabase(false, { quiz_id: quiz.id });
          return { status: 'ok', source: 'supabase', upStats };
        }
      }

      // Fallback กรณีไม่ได้เชื่อมต่อ Supabase ให้ซิงก์ตรงเข้า Google Sheets เหมือนเดิม
      upStats = await uploadAllPendingQuizImagesToDrive(quiz, onProgress);
      const syncRes = await syncQuizToGoogleSheet(quiz);
      if (syncRes) {
        if (syncRes.uploadedImages) {
          Object.entries(syncRes.uploadedImages).forEach(([qIdxStr, info]) => {
            const qi = Number(qIdxStr);
            if (quiz.questions[qi] && info && info.imageUrl) {
              if (quiz.questions[qi].imageUrl?.startsWith('data:')) {
                localImageDataUrlCache[info.imageUrl] = quiz.questions[qi].imageUrl;
              }
              quiz.questions[qi].imageUrl = info.imageUrl;
              quiz.questions[qi].imageDriveFileId = info.fileId;
              quiz.questions[qi].imageFolderUrl = info.folderUrl || DRIVE_IMAGES_ROOT_FOLDER_URL;
            }
          });
        }
        if (syncRes.uploadedOptionImages) {
          Object.entries(syncRes.uploadedOptionImages).forEach(([qIdxStr, optMap]) => {
            const qi = Number(qIdxStr);
            if (quiz.questions[qi] && optMap && typeof optMap === 'object') {
              if (!Array.isArray(quiz.questions[qi].optionImages)) quiz.questions[qi].optionImages = [];
              Object.entries(optMap).forEach(([oiStr, info]) => {
                const oi = Number(oiStr);
                if (info && info.imageUrl) {
                  if (quiz.questions[qi].optionImages[oi]?.startsWith('data:')) {
                    localImageDataUrlCache[info.imageUrl] = quiz.questions[qi].optionImages[oi];
                  }
                  quiz.questions[qi].optionImages[oi] = info.imageUrl;
                }
              });
            }
          });
        }
        if (syncRes.status === 'ok') {
          quiz._cloudSyncedFingerprint = computeQuizSyncFingerprint(quiz);
        }
      }
      saveAppState(false);
      renderQuizLibrary();
      return { status: syncRes?.status || 'error', syncRes, upStats };
    } finally {
      delete inFlightQuizSyncPromises[quiz.id];
    }
  })();

  return await inFlightQuizSyncPromises[quiz.id];
}

async function autoSyncPendingQuizzesInBackground(quizzesToSync) {
  if (!appSettings.gasWebAppUrl || autoSyncBatchRunning) return;
  const seen = new Set();
  const list = (quizzesToSync || []).filter(q => {
    if (!q || !q.id || seen.has(q.id)) return false;
    if (!canCurrentTrainerAutoSyncQuiz(q)) return false;
    seen.add(q.id);
    return true;
  });
  if (list.length === 0) return;

  autoSyncBatchRunning = true;
  try {
    showToast(`☁️ ระบบกำลังซิงก์ชุดข้อสอบและรูปภาพ (${list.length} ชุด) ขึ้น Google Drive & Sheets อัตโนมัติ...`);
    let okCount = 0;
    for (const q of list) {
      const res = await ensureQuizSyncedToCloud(q, { force: true });
      if (res && (res.status === 'ok' || res.status === 'already_synced')) {
        okCount++;
      }
    }
    if (okCount > 0) {
      showToast(`✅ ซิงก์ชุดข้อสอบและรูปภาพขึ้น Google Drive & Sheets อัตโนมัติเรียบร้อยแล้ว (${okCount} ชุด)!`);
    }
  } finally {
    autoSyncBatchRunning = false;
  }
}

async function uploadAllPendingQuizImagesToDrive(quizObj, onProgress = null) {
  if (!appSettings.gasWebAppUrl || !quizObj || !Array.isArray(quizObj.questions) || driveUploadKnownUnavailable) {
    return { uploaded: 0, failed: 0, driveSkipped: driveUploadKnownUnavailable };
  }
  const tasks = [];
  quizObj.questions.forEach((qItem, qi) => {
    if (!qItem) return;
    if (typeof qItem.imageUrl === 'string' && qItem.imageUrl.startsWith('data:image/')) {
      tasks.push({ kind: 'question', qItem, qi, dataUrl: qItem.imageUrl });
    }
    if (Array.isArray(qItem.optionImages)) {
      qItem.optionImages.forEach((oImg, oi) => {
        if (typeof oImg === 'string' && oImg.startsWith('data:image/')) {
          tasks.push({ kind: 'option', qItem, qi, oi, dataUrl: oImg });
        }
      });
    }
  });

  if (tasks.length === 0) return { uploaded: 0, failed: 0, driveSkipped: false };

  let uploaded = 0;
  let failed = 0;

  const runSingleDriveUpload = async (t) => {
    const mimeMatch = t.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const isOpt = t.kind === 'option';
    const letter = isOpt ? getChoiceLetter(t.oi) : '';
    const qNumLabel = isOpt ? `${t.qi + 1}_Opt${letter}` : (t.qi + 1);
    const fName = isOpt ? `Q${t.qi + 1}_Opt${letter}_image.jpg` : `Q${t.qi + 1}_image.jpg`;

    const upRes = await callGoogleScript({
      action: 'uploadQuestionImage',
      quizTitle: quizObj.title,
      questionNum: qNumLabel,
      fileName: fName,
      mimeType: mimeType,
      base64Data: t.dataUrl,
      rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
    });

    if (upRes && upRes.status === 'ok' && upRes.imageUrl) {
      localImageDataUrlCache[upRes.imageUrl] = t.dataUrl;
      if (upRes.fileId) localImageDataUrlCache[upRes.fileId] = t.dataUrl;
      if (isOpt) {
        t.qItem.optionImages[t.oi] = upRes.imageUrl;
      } else {
        t.qItem.imageUrl = upRes.imageUrl;
        t.qItem.imageDriveFileId = upRes.fileId || '';
        t.qItem.imageFolderUrl = upRes.folderUrl || DRIVE_IMAGES_ROOT_FOLDER_URL;
      }
      uploaded++;
      if (onProgress) onProgress(uploaded + failed, tasks.length);
      return true;
    }
    failed++;
    if (onProgress) onProgress(uploaded + failed, tasks.length);
    return false;
  };

  // ทดสอบรูปแรกก่อน หาก Apps Script ยังไม่ได้เปิดสิทธิ์ DriveApp.createFile ให้สลับไปเก็บรูปลง Google Sheets / ImageStore โดยตรงทันทีโดยไม่เสียเวลารอ 60+ รูป!
  const firstOk = await runSingleDriveUpload(tasks[0]);
  if (!firstOk) {
    driveUploadKnownUnavailable = true;
    return { uploaded: 0, failed: 1, driveSkipped: true };
  }

  const remaining = tasks.slice(1);
  const BATCH_SIZE = 4;
  for (let i = 0; i < remaining.length; i += BATCH_SIZE) {
    const batch = remaining.slice(i, i + BATCH_SIZE);
    await Promise.all(batch.map(runSingleDriveUpload));
  }

  return { uploaded, failed, driveSkipped: false };
}

async function saveBuilderQuiz() {
  const rawTitle = document.getElementById('builderQuizTitle').value.trim() || 'ชุดข้อสอบใหม่ (' + new Date().toLocaleDateString('th-TH') + ')';
  const title = rawTitle.replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || rawTitle;
  const subject = document.getElementById('builderQuizSubject').value.trim() || 'ทั่วไป';
  const rawPass = document.getElementById('builderQuizPassPercent')?.value;
  const passPercent = (rawPass !== '' && rawPass !== undefined && !isNaN(Number(rawPass)))
    ? Math.min(100, Math.max(0, Number(rawPass)))
    : 80;

  if (builderQuestions.length === 0) {
    return showToast('กรุณาเพิ่มคำถามอย่างน้อย 1 ข้อก่อนบันทึก');
  }

  const saveBtn = document.querySelector('#createQuizModal .modal-footer .btn-primary-blue');
  const origBtnHtml = saveBtn ? saveBtn.innerHTML : '';
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = '⏳ กำลังเตรียมบันทึกข้อสอบและรูปภาพ...';
  }

  try {
    // รอให้รูปภาพที่กำลังอัปโหลดขึ้น Google Drive เสร็จก่อน (สูงสุด 15 วินาที) เพื่อไม่ให้รูปหลุดเมื่อกดบันทึกทันที
    if (builderQuestions.some(q => q._uploadingDrive || (q._uploadingOptionCount || 0) > 0)) {
      showToast('⏳ กำลังรอการอัปโหลดรูปภาพขึ้น Google Drive ให้เสร็จสมบูรณ์...');
      const waitStart = Date.now();
      while (builderQuestions.some(q => q._uploadingDrive || (q._uploadingOptionCount || 0) > 0) && (Date.now() - waitStart) < 15000) {
        await new Promise(r => setTimeout(r, 300));
      }
    }

    // ล้างสถานะชั่วคราวก่อนบันทึก
    const cleanQuestions = builderQuestions.map(q => {
      const copy = Object.assign({}, q);
      delete copy._uploadingDrive;
      delete copy._uploadingOptionCount;
      return copy;
    });

    const now = new Date().toISOString();
    const ownerUsername = getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME;
    let savedQuiz = null;

    if (builderEditingQuizId) {
      const idx = appState.quizzes.findIndex(q => q.id === builderEditingQuizId);
      if (idx !== -1) {
        appState.quizzes[idx].title = title;
        appState.quizzes[idx].subject = subject;
        appState.quizzes[idx].passPercent = passPercent;
        appState.quizzes[idx].questions = cleanQuestions;
        if (!appState.quizzes[idx].createdBy) {
          appState.quizzes[idx].createdBy = ownerUsername;
        }
        appState.quizzes[idx].updatedAt = now;
        savedQuiz = appState.quizzes[idx];
      }
    }

    if (!savedQuiz) {
      savedQuiz = {
        id: 'QUIZ_' + Date.now(),
        title: title,
        subject: subject,
        passPercent: passPercent,
        createdBy: ownerUsername,
        shareCode: 'HANA-' + Math.floor(100000 + Math.random() * 900000),
        createdAt: now,
        updatedAt: now,
        questions: cleanQuestions
      };
      appState.quizzes.unshift(savedQuiz);
    }

    // หากมี activeSession ที่กำลังเปิดข้อสอบชุดนี้อยู่ ให้อัปเดตชื่อตามไปด้วย
    if (appState.activeSession && appState.activeSession.quizId === savedQuiz.id) {
      appState.activeSession.quizTitle = savedQuiz.title;
    }

    saveAppState();
    renderQuizLibrary();

    if (isSupabaseConfigured() || appSettings.gasWebAppUrl) {
      if (saveBtn) saveBtn.textContent = `⏳ กำลังบันทึกข้อสอบ ${cleanQuestions.length} ข้อ ขึ้น Supabase & ซิงก์ Google Sheet...`;
      showToast(`💾 กำลังบันทึกชุดข้อสอบ "${title}" (${cleanQuestions.length} ข้อ) ขึ้น Supabase...`);
      await ensureQuizSyncedToCloud(savedQuiz, {
        force: true,
        onProgress: (done, total) => {
          if (saveBtn) saveBtn.textContent = `⏳ กำลังอัปโหลดรูปภาพ (${done}/${total})...`;
        }
      });
    }

    closeModal('createQuizModal');
    showToast(`✅ บันทึกชุดข้อสอบ "${title}" (ครบ ${cleanQuestions.length} ข้อ) เรียบร้อยแล้ว!`);
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = origBtnHtml || '💾 บันทึกชุดข้อสอบ (Save & Sync Google Sheet)';
    }
  }
}

// ================= WORD (.docx), PDF (.pdf), EXCEL (.xlsx) PARSER =================
async function handleDocumentUpload(event, sourceMode) {
  const file = event.target.files[0];
  if (!file) return;

  const statusBox = document.getElementById('extractStatusBox');
  if (statusBox) statusBox.textContent = `⏳ กำลังอ่านไฟล์ "${file.name}" ...`;
  showToast(`กำลังสกัดข้อสอบจากไฟล์ ${file.name}...`);

  if (!document.getElementById('builderQuizTitle').value) {
    document.getElementById('builderQuizTitle').value = file.name
      .replace(/\.[^/.]+$/, '')
      .replace(/^(?:Exam|Quiz)[\s_-]+/i, '')
      .trim();
  }

  const ext = file.name.split('.').pop().toLowerCase();

  try {
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
      const parsed = parseExcelRowsToQuestions(rows);
      if (parsed.length > 0) {
        builderQuestions = builderQuestions.concat(parsed);
        renderBuilderQuestions();
        if (statusBox) statusBox.textContent = `✅ ดึงข้อสอบจากไฟล์ Excel สำเร็จ ${parsed.length} ข้อ!`;
        showToast(`ดึงข้อสอบจาก Excel สำเร็จ ${parsed.length} ข้อ!`);
        return;
      }
      const rawText = XLSX.utils.sheet_to_txt(workbook.Sheets[sheetName]);
      await extractQuestionsFromRawText(rawText, file.name);
    } else if (ext === 'docx') {
      const arrayBuffer = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
      await extractQuestionsFromRawText(result.value, file.name);
    } else if (ext === 'pdf') {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      let fullText = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const strings = content.items.map(item => item.str);
        fullText += strings.join(' ') + '\n';
      }
      await extractQuestionsFromRawText(fullText, file.name);
    } else {
      const text = await file.text();
      await extractQuestionsFromRawText(text, file.name);
    }
  } catch (err) {
    console.error(err);
    if (statusBox) statusBox.textContent = `⚠️ เกิดข้อผิดพลาดในการอ่านไฟล์: ${err.message}`;
    showToast('ไม่สามารถอ่านไฟล์ได้ กรุณาตรวจสอบรูปแบบไฟล์');
  }
}

function parseExcelRowsToQuestions(rows) {
  const result = [];
  rows.forEach((row, idx) => {
    const keys = Object.keys(row);
    if (keys.length === 0) return;

    const qText = row['Question'] || row['question'] || row['โจทย์'] || row['คำถาม'] || row[keys[0]] || '';
    if (!String(qText).trim() || String(qText).toLowerCase() === 'question') return;

    const rawType = String(row['Type'] || row['type'] || row['ประเภท'] || 'MC').toUpperCase();
    const optA = row['Option A'] || row['A'] || row['ก'] || row['ตัวเลือก A'] || row[keys[1]] || '';
    const optB = row['Option B'] || row['B'] || row['ข'] || row['ตัวเลือก B'] || row[keys[2]] || '';
    const optC = row['Option C'] || row['C'] || row['ค'] || row['ตัวเลือก C'] || row[keys[3]] || '';
    const optD = row['Option D'] || row['D'] || row['ง'] || row['ตัวเลือก D'] || row[keys[4]] || '';
    const extraOpts = [];
    for (let cIdx = 4; cIdx < 26; cIdx++) {
      const ch = getChoiceLetter(cIdx);
      const val = row['Option ' + ch] || row[ch] || row['ตัวเลือก ' + ch] || '';
      if (String(val).trim() !== '') extraOpts.push(`${ch}. ${String(val).trim()}`);
    }
    let ans = String(row['Answer'] || row['Correct'] || row['เฉลย'] || row['คำตอบ'] || row[keys[5]] || 'A').trim();

    const mapThaiToEng = { 'ก': 'A', 'ข': 'B', 'ค': 'C', 'ง': 'D', 'จ': 'E', 'ฉ': 'F', 'ช': 'G', 'ซ': 'H', 'ฌ': 'I', 'ญ': 'J' };
    if (mapThaiToEng[ans]) ans = mapThaiToEng[ans];

    let type = 'MC';
    if (rawType.includes('TF') || rawType.includes('TRUE')) type = 'TF';
    else if (rawType.includes('SA') || rawType.includes('SHORT')) type = 'SA';
    else if (!optA && !optB) type = 'SA';

    result.push({
      id: 'Q_XLS_' + Date.now() + '_' + idx,
      type: type,
      text: String(qText).trim(),
      options: type === 'MC'
        ? [`A. ${optA}`, `B. ${optB}`, `C. ${optC}`, `D. ${optD}`, ...extraOpts]
        : (type === 'TF' ? ['True', 'False'] : []),
      correctAnswer: type === 'MC' ? ans.toUpperCase().charAt(0) : ans,
      explanation: String(row['Explanation'] || row['คำอธิบาย'] || ''),
      points: 1
    });
  });
  return result;
}

async function extractQuestionsFromRawText(rawText, sourceName = '') {
  const statusBox = document.getElementById('extractStatusBox');

  if (appSettings.geminiApiKey && rawText.trim().length > 20) {
    try {
      if (statusBox) statusBox.textContent = '✨ กำลังใช้ Gemini AI วิเคราะห์และแยกข้อสอบจากเอกสาร...';
      const aiQuestions = await callGeminiToExtractQuestions(rawText);
      if (aiQuestions && aiQuestions.length > 0) {
        builderQuestions = builderQuestions.concat(aiQuestions);
        renderBuilderQuestions();
        if (statusBox) statusBox.textContent = `✅ สกัดข้อสอบด้วย AI สำเร็จ ${aiQuestions.length} ข้อ จาก "${sourceName}"`;
        showToast(`สกัดข้อสอบสำเร็จ ${aiQuestions.length} ข้อ!`);
        return;
      }
    } catch (e) {
      console.warn('Gemini fallback to local regex parser:', e);
    }
  }

  const parsed = smartParseTextToQuestions(rawText);
  if (parsed.length > 0) {
    builderQuestions = builderQuestions.concat(parsed);
    renderBuilderQuestions();
    if (statusBox) statusBox.textContent = `✅ ดึงข้อสอบสำเร็จ ${parsed.length} ข้อ จาก "${sourceName}"`;
    showToast(`ดึงข้อสอบสำเร็จ ${parsed.length} ข้อ!`);
  } else {
    if (statusBox) statusBox.textContent = '⚠️ ไม่พบรูปแบบข้อสอบชัดเจน ระบบได้นำข้อความใส่ในช่อง Copy-Paste ให้ปรับแต่งต่อได้ทันที';
    document.getElementById('copyPasteTextarea').value = rawText;
    openCreateQuizFeature('copypaste');
  }
}

function smartParseTextToQuestions(text) {
  // รองรับกรณีเลขข้อติดกับคำว่า True/False ของข้อก่อนหน้า เช่น "True23. กรณี..."
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/(True|False)\s*(\d{1,3}[\.\)\s])/gi, '$1\n$2')
    .trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n(?=\s*(?:ข้อที่\s*\d+|ข้อ\s*\d+|\d{1,3}[\.\)\:\s]))/g);
  const questions = [];
  const thaiToEng = { 'ก': 'A', 'ข': 'B', 'ค': 'C', 'ง': 'D', 'จ': 'E', 'ฉ': 'F', 'ช': 'G', 'ซ': 'H', 'ฌ': 'I', 'ญ': 'J' };

  blocks.forEach((block, bIdx) => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    let qLine = lines[0].replace(/^(?:ข้อที่\s*\d+|ข้อ\s*\d+|\d{1,3})[\.\)\:\s]+/, '').trim();
    if (!qLine) return;

    const options = [];
    let correctAns = '';

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];

      const ansMatch = line.match(/^(?:เฉลย|คำตอบ|Answer|Correct|Key)[\s\:\=\-]+([A-Zก-ญ]|True|False|.+)$/i);
      if (ansMatch) {
        let rawAns = ansMatch[1].trim().replace(/[\.\)]$/, '');
        if (thaiToEng[rawAns]) rawAns = thaiToEng[rawAns];
        correctAns = rawAns;
        continue;
      }

      // รองรับตัวเลือก A-Z และ ก-ญ ทั้งแบบมีจุด/วงเล็บ (C.Tombstone) และไม่มีจุด (A Insufficient solder, G Alloftheabove)
      const optMatch = line.match(/^([A-Zก-ญ])(?:([\.\)])\s*|\s+)(.+)$/i);
      const candKey = optMatch ? (thaiToEng[optMatch[1]] || optMatch[1].toUpperCase()) : '';
      const hasPunct = Boolean(optMatch && optMatch[2]);
      const expectedNext = getChoiceLetter(options.length);
      if (optMatch && (hasPunct || candKey === expectedNext || (options.length === 0 && candKey === 'A'))) {
        let keyChar = candKey;
        let optText = optMatch[3].trim();
        if (optText.endsWith('*')) {
          correctAns = keyChar;
          optText = optText.replace(/\*+$/, '').trim();
        }
        options.push(`${keyChar}. ${optText}`);
      } else {
        // บรรทัดต่อเนื่องของโจทย์ยาว
        qLine += ' ' + line;
      }
    }

    // ตรวจสอบกรณีโจทย์ลงท้ายด้วย True หรือ False (เช่นไฟล์แบบวัดผลการปฐมนิเทศ 25 ข้อ)
    let type = 'MC';
    const trailingTF = qLine.match(/\s+(True|False)\s*$/i);
    if (options.length === 0 && trailingTF) {
      type = 'TF';
      correctAns = trailingTF[1].charAt(0).toUpperCase() + trailingTF[1].slice(1).toLowerCase();
      qLine = qLine.replace(/\s+(True|False)\s*$/i, '').trim();
    } else if (options.length === 0) {
      if (/true\s*\/\s*false|ถูก\s*หรือ\s*ผิด|ใช่หรือไม่/i.test(block)) {
        type = 'TF';
      } else {
        type = 'SA';
      }
    }

    questions.push({
      id: 'Q_PARSE_' + Date.now() + '_' + bIdx,
      type: type,
      text: qLine,
      options: type === 'MC'
        ? (options.length >= 2 ? options : ['A. ตัวเลือก 1', 'B. ตัวเลือก 2', 'C. ตัวเลือก 3', 'D. ตัวเลือก 4'])
        : (type === 'TF' ? ['True', 'False'] : []),
      correctAnswer: correctAns || (type === 'MC' ? 'A' : (type === 'TF' ? 'True' : '')),
      explanation: '',
      points: 1
    });
  });

  return questions;
}

function parseCopyPasteText() {
  const raw = document.getElementById('copyPasteTextarea').value;
  if (!raw.trim()) return showToast('กรุณาวางข้อความข้อสอบก่อน');
  const parsed = smartParseTextToQuestions(raw);
  if (parsed.length === 0) {
    return showToast('ไม่พบรูปแบบข้อสอบ กรุณาขึ้นต้นข้อด้วยตัวเลข เช่น 1. โจทย์...');
  }
  builderQuestions = builderQuestions.concat(parsed);
  renderBuilderQuestions();
  showToast(`แปลงข้อความเป็นข้อสอบสำเร็จ ${parsed.length} ข้อ!`);
}

// ================= AI QUESTION GENERATOR =================
async function generateQuestionsWithAI() {
  const promptText = document.getElementById('aiPromptInput').value.trim();
  const count = Number(document.getElementById('aiQuestionCount').value || 5);
  const qType = document.getElementById('aiQuestionType').value || 'MIXED';

  if (!promptText) {
    return showToast('กรุณาพิมพ์หัวข้อหรือเนื้อหาที่ต้องการให้สร้างข้อสอบ');
  }

  if (!document.getElementById('builderQuizTitle').value) {
    document.getElementById('builderQuizTitle').value = promptText.substring(0, 45);
  }

  showToast('✨ กำลังสร้างข้อสอบอัตโนมัติ...');

  if (appSettings.geminiApiKey) {
    try {
      const prompt = `สร้างข้อสอบจำนวน ${count} ข้อ ในหัวข้อ: "${promptText}" รูปแบบคำถาม: ${qType} (MC=ปรนัย 4 ตัวเลือก A-D, TF=True/False, SA=เติมคำตอบสั้นๆ) ตอบกลับเป็น JSON Array เท่านั้น ตามโครงสร้าง: [{"type":"MC","text":"โจทย์","options":["A. ...","B. ...","C. ...","D. ..."],"correctAnswer":"A","explanation":"..."}]`;
      const generated = await callGeminiToExtractQuestions(prompt);
      if (generated && generated.length > 0) {
        builderQuestions = builderQuestions.concat(generated);
        renderBuilderQuestions();
        showToast(`✨ สร้างข้อสอบด้วย Gemini AI สำเร็จ ${generated.length} ข้อ!`);
        return;
      }
    } catch (err) {
      console.warn('Gemini API error, using smart built-in generator:', err);
    }
  }

  const generated = generateBuiltInQuestions(promptText, count, qType);
  builderQuestions = builderQuestions.concat(generated);
  renderBuilderQuestions();
  showToast(`✨ สร้างข้อสอบสำเร็จ ${generated.length} ข้อ!`);
}

async function callGeminiToExtractQuestions(contentOrPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(appSettings.geminiApiKey)}`;
  const systemInstruction = `คุณคือระบบสกัดและสร้างข้อสอบอัจฉริยะของ Hana Exam Online ให้แปลงข้อมูลที่ได้รับเป็น JSON Array ของข้อสอบเท่านั้น ห้ามมี Markdown คั่น โครงสร้างแต่ละข้อคือ: {"type": "MC" หรือ "TF" หรือ "SA", "text": "โจทย์คำถาม", "options": ["A. ...", "B. ...", "C. ...", "D. ..."], "correctAnswer": "A หรือ True หรือ คำตอบสั้น", "explanation": "คำอธิบายเฉลย"}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: systemInstruction + '\n\nเนื้อหา:\n' + contentOrPrompt }] }]
    })
  });
  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const jsonMatch = rawText.match(/\[[\s\S]*\]/);
  if (!jsonMatch) throw new Error('Invalid JSON from AI');
  const arr = JSON.parse(jsonMatch[0]);
  return arr.map((item, idx) => ({
    id: 'Q_AI_' + Date.now() + '_' + idx,
    type: item.type || 'MC',
    text: item.text || '',
    options: item.options || [],
    correctAnswer: item.correctAnswer || 'A',
    explanation: item.explanation || '',
    points: 1
  }));
}

function generateBuiltInQuestions(topic, count, prefType) {
  const templates = [
    {
      type: 'MC',
      text: `ข้อใดอธิบายหลักการสำคัญและมาตรฐานของ "${topic}" ได้ถูกต้องที่สุด?`,
      options: [
        `A. ปฏิบัติตามขั้นตอนมาตรฐาน (WI/SOP) ของ ${topic} อย่างเคร่งครัดเพื่อคุณภาพและความปลอดภัย`,
        `B. เป็นส่วนประกอบรองที่ไม่มีผลต่อการทำงานหลัก`,
        `C. สามารถข้ามขั้นตอนการตรวจสอบได้หากเร่งด่วน`,
        `D. ไม่มีข้อใดกล่าวถูกต้อง`
      ],
      correctAnswer: 'A'
    },
    {
      type: 'TF',
      text: `การตรวจสอบความพร้อมก่อนเริ่มงานในหัวข้อ "${topic}" ช่วยลดความผิดพลาดและของเสีย (Defect) ในสายการผลิตได้ ใช่หรือไม่?`,
      options: ['True', 'False'],
      correctAnswer: 'True'
    },
    {
      type: 'SA',
      text: `จงระบุคำสำคัญ (Keyword) หรือหัวใจหลักของเรื่อง "${topic}" มา 1 คำ`,
      options: [],
      correctAnswer: topic.split(' ')[0] || topic
    },
    {
      type: 'MC',
      text: `ปัจจัยในข้อใดส่งผลโดยตรงต่อประสิทธิภาพของ "${topic}" มากที่สุด?`,
      options: [
        `A. ความเข้าใจในโครงสร้าง มาตรฐานการทำงาน และการตรวจสอบอย่างสม่ำเสมอ`,
        `B. การสุ่มค่าพารามิเตอร์โดยไม่วัดผล`,
        `C. การตัดขั้นตอนการตรวจสอบออกทั้งหมด`,
        `D. การใช้ข้อมูลที่ไม่เกี่ยวข้องมาวิเคราะห์`
      ],
      correctAnswer: 'A'
    },
    {
      type: 'MC',
      text: `ข้อใดคือผลลัพธ์ที่ได้จากการประยุกต์ใช้ "${topic}" อย่างถูกต้อง?`,
      options: [
        `A. ได้ชิ้นงานและผลลัพธ์ที่แม่นยำ ตรวจสอบย้อนกลับได้ และตรงตามมาตรฐานลูกค้า`,
        `B. ทำให้ขั้นตอนซับซ้อนขึ้นโดยไม่เกิดผลลัพธ์`,
        `C. ไม่สามารถวัดผลการทำงานได้`,
        `D. เกิดความคลาดเคลื่อนสูงกว่ามาตรฐาน`
      ],
      correctAnswer: 'A'
    }
  ];

  const out = [];
  for (let i = 0; i < count; i++) {
    const base = templates[i % templates.length];
    const finalType = prefType === 'MIXED' ? base.type : prefType;
    out.push({
      id: 'Q_GEN_' + Date.now() + '_' + i,
      type: finalType,
      text: `(${i + 1}) ` + base.text,
      options: finalType === 'MC'
        ? base.options
        : (finalType === 'TF' ? ['True', 'False'] : []),
      correctAnswer: finalType === 'MC' ? 'A' : (finalType === 'TF' ? 'True' : (topic.split(' ')[0] || 'ถูกต้อง')),
      explanation: `คำอธิบายเพิ่มเติมเกี่ยวกับ ${topic}`,
      points: 1
    });
  }
  return out;
}

// ================= EXCEL TEMPLATE DOWNLOAD & SHARE CODE IMPORT =================
function downloadExcelQuizTemplate() {
  const sampleRows = [
    {
      'Type': 'MC',
      'Question': 'อุปกรณ์ป้องกันไฟฟ้าสถิต (ESD) ที่พนักงานต้องสวมใส่ที่ข้อมือคืออะไร?',
      'Option A': 'Wrist Strap',
      'Option B': 'Safety Glasses',
      'Option C': 'Ear Plugs',
      'Option D': 'Hair Net',
      'Answer': 'A',
      'Explanation': 'Wrist Strap ใช้ถ่ายเทประจุไฟฟ้าสถิตจากร่างกายลงสู่กราวด์'
    },
    {
      'Type': 'TF',
      'Question': 'พนักงานต้องตรวจสอบค่าความต้านทานของสายรัดข้อมือ (Wrist Strap) ทุกวันก่อนเริ่มงาน',
      'Option A': 'True',
      'Option B': 'False',
      'Option C': '',
      'Option D': '',
      'Answer': 'True',
      'Explanation': ''
    },
    {
      'Type': 'SA',
      'Question': 'หน่วยวัดค่าความต้านทานไฟฟ้าคืออะไร?',
      'Option A': '',
      'Option B': '',
      'Option C': '',
      'Option D': '',
      'Answer': 'โอห์ม',
      'Explanation': ''
    }
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Hana_Exam_Template');
  XLSX.writeFile(wb, 'Hana_Exam_Online_Template.xlsx');
  showToast('ดาวน์โหลดไฟล์ Hana_Exam_Online_Template.xlsx เรียบร้อยแล้ว');
}

function handleExcelTemplateUpload(event) {
  handleDocumentUpload(event, 'excelcode');
}

function importQuizByShareCode() {
  const code = document.getElementById('importShareCodeInput').value.trim().toUpperCase();
  if (!code) return showToast('กรุณากรอกรหัสชุดข้อสอบ เช่น HANA-269251');
  const found = appState.quizzes.find(q => String(q.shareCode).toUpperCase() === code);
  if (found) {
    builderQuestions = builderQuestions.concat(JSON.parse(JSON.stringify(found.questions)));
    document.getElementById('builderQuizTitle').value = found.title + ' (Imported)';
    renderBuilderQuestions();
    showToast(`นำเข้าข้อสอบจากรหัส ${code} สำเร็จ ${found.questions.length} ข้อ!`);
  } else {
    showToast(`ไม่พบรหัสชุดข้อสอบ ${code} ในคลังปัจจุบัน`);
  }
}

// ================= LAUNCH ACTIVITIES (MATCHES IMAGE 2 — ALL UNLOCKED) =================
function selectDeliveryMethod(method) {
  selectedDeliveryMethod = method || 'instant_feedback';
  document.querySelectorAll('#deliveryMethodList .delivery-method-card').forEach(card => {
    const isSel = card.getAttribute('data-method') === selectedDeliveryMethod;
    card.classList.toggle('selected', isSel);
    const radio = card.querySelector('input[type="radio"]');
    if (radio) radio.checked = isSel;
  });
}

function toggleLaunchSubSetting(elId, isChecked) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.style.display = isChecked ? 'flex' : 'none';
}

function openLaunchQuizModal(activityType = 'quiz', preselectedQuizId = null) {
  pendingLaunchType = activityType;

  const roomSel = document.getElementById('launchSelectRoomCode');
  if (roomSel) {
    const rooms = getVisibleRooms();
    const curRoom = getTabRoomCode();
    roomSel.innerHTML = rooms.map(rm => {
      const codeUp = String(rm.code).toUpperCase();
      const liveSess = appState.activeSessionsByRoom?.[codeUp];
      const liveTag = (liveSess && liveSess.status === 'active') ? ' [● กำลังเปิดสอบ]' : '';
      const selected = codeUp === curRoom ? 'selected' : '';
      return `<option value="${escapeHtml(rm.code)}" ${selected}>${escapeHtml(rm.code)} — ${escapeHtml(rm.name)}${liveTag}</option>`;
    }).join('');
    updateLaunchRoomConflictHint();
  }

  const sel = document.getElementById('launchSelectQuizId');
  const visibleQuizzes = getVisibleQuizzes();
  if (visibleQuizzes.length === 0) {
    sel.innerHTML = `<option value="">-- ยังไม่มีชุดข้อสอบของคุณ (กรุณาสร้างชุดข้อสอบในหน้า Library ก่อน) --</option>`;
  } else {
    sel.innerHTML = visibleQuizzes.map(q => {
      const isSel = preselectedQuizId && q.id === preselectedQuizId ? 'selected' : '';
      return `<option value="${q.id}" ${isSel}>${escapeHtml(q.title)} (${(q.questions || []).length} ข้อ)</option>`;
    }).join('');
  }

  selectDeliveryMethod(activityType === 'team' ? 'team_challenge' : 'instant_feedback');
  // ตั้งค่าเริ่มต้นให้คละข้อสอบและคละตัวเลือกคำตอบเสมอ ป้องกันพนักงานที่นั่งติดกันถามกัน
  const shufQEl = document.getElementById('launchSettingShuffle');
  const shufAEl = document.getElementById('launchSettingShuffleAnswers');
  if (shufQEl) shufQEl.checked = true;
  if (shufAEl) shufAEl.checked = true;

  document.getElementById('launchModalTitle').textContent =
    activityType === 'team' ? '🚀 Team Challenge Settings' : '📝 Launch Exam / Quiz Settings';
  openModal('launchQuizModal');
}

function updateLaunchRoomConflictHint() {
  const roomSel = document.getElementById('launchSelectRoomCode');
  const hintEl = document.getElementById('launchRoomConflictHint');
  if (!roomSel || !hintEl) return;
  const codeUp = String(roomSel.value || '').toUpperCase().trim();
  const liveSess = appState.activeSessionsByRoom?.[codeUp];
  if (liveSess && liveSess.status !== 'finished' && liveSess.status !== 'cleared') {
    hintEl.style.display = 'block';
    hintEl.innerHTML = `⚠️ ห้อง <b>${escapeHtml(codeUp)}</b> กำลังเปิดสอบ "<b>${escapeHtml(liveSess.quizTitle || '')}</b>" อยู่ — หากต้องการเปิดสอบอีกวิชาพร้อมกัน กดปุ่ม <b>+ สร้างห้องใหม่ (เปิดสอบพร้อมกัน)</b> ด้านบนได้เลย`;
  } else {
    hintEl.style.display = 'none';
  }
}

function quickCreateConcurrentRoomFromLaunch() {
  const ownerId = getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME;
  const baseCode = String(currentTrainer?.defaultRoom || ('HANA-' + ownerId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().substring(0, 8))).toUpperCase();
  const existingCodes = new Set((appState.rooms || []).map(r => String(r.code || '').toUpperCase()));
  let idx = 2;
  let newCode = `${baseCode}-${idx}`;
  while (existingCodes.has(newCode)) {
    idx++;
    newCode = `${baseCode}-${idx}`;
  }
  const now = new Date().toISOString();
  const newRoom = {
    code: newCode,
    name: `ห้องสอบ ${newCode} (เปิดสอบคู่ขนาน)`,
    department: currentTrainer?.department || 'Training / HRD',
    ownerEmpId: ownerId,
    createdAt: now,
    updatedAt: now
  };
  if (!Array.isArray(appState.rooms)) appState.rooms = getDefaultRooms();
  appState.rooms.unshift(newRoom);
  setTabRoomCode(newCode, false);
  saveAppState(false);

  saveRoomToSupabase(newRoom);
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({ action: 'saveRoom', room: newRoom });
  }

  const roomSel = document.getElementById('launchSelectRoomCode');
  if (roomSel) {
    const rooms = getVisibleRooms();
    roomSel.innerHTML = rooms.map(rm => {
      const codeUp = String(rm.code).toUpperCase();
      const liveSess = appState.activeSessionsByRoom?.[codeUp];
      const liveTag = (liveSess && liveSess.status === 'active') ? ' [● กำลังเปิดสอบ]' : '';
      const selected = codeUp === newCode ? 'selected' : '';
      return `<option value="${escapeHtml(rm.code)}" ${selected}>${escapeHtml(rm.code)} — ${escapeHtml(rm.name)}${liveTag}</option>`;
    }).join('');
    updateLaunchRoomConflictHint();
  }
  renderRoomsManagement();
  showToast(`🎉 สร้างห้องใหม่ "${newCode}" สำหรับเปิดสอบแยกแท็บพร้อมกันเรียบร้อยแล้ว!`);
}

function readLaunchModalSettings() {
  const deliveryMethod = selectedDeliveryMethod || 'instant_feedback';
  return {
    deliveryMethod: deliveryMethod,
    requireNames: document.getElementById('launchSettingRequireNames')?.checked ?? true,
    shuffle: document.getElementById('launchSettingShuffle')?.checked ?? true,
    shuffleAnswers: document.getElementById('launchSettingShuffleAnswers')?.checked ?? true,
    instantFeedback: document.getElementById('launchSettingInstantFeedback')?.checked ?? true,
    showFinalScore: document.getElementById('launchSettingShowFinalScore')?.checked ?? true,
    oneAttempt: document.getElementById('launchSettingOneAttempt')?.checked ?? false,
    timeLimitEnabled: document.getElementById('launchSettingTimeLimit')?.checked ?? false,
    timeLimitMinutes: Math.max(1, Number(document.getElementById('launchSettingTimeLimitMinutes')?.value || 15)),
    activityMonitoring: document.getElementById('launchSettingActivityMonitoring')?.checked ?? false,
    restrictionsEnabled: document.getElementById('launchSettingRestrictions')?.checked ?? false,
    blockCopyPaste: document.getElementById('launchSettingBlockCopy')?.checked ?? true,
    accessPasscode: (document.getElementById('launchSettingPasscode')?.value || '').trim(),
    teacherPacedIndex: 0
  };
}

function confirmLaunchSelectedQuiz() {
  const quizId = document.getElementById('launchSelectQuizId').value;
  const chosenRoom = document.getElementById('launchSelectRoomCode')?.value || getTabRoomCode();
  if (!quizId) return showToast('กรุณาเลือกชุดข้อสอบก่อน');

  if (chosenRoom) {
    setTabRoomCode(chosenRoom.toUpperCase(), false);
    updateRoomBadges();
  }

  const settings = readLaunchModalSettings();
  const actType = settings.deliveryMethod === 'team_challenge' ? 'team' : (pendingLaunchType || 'quiz');

  closeModal('launchQuizModal');
  startNewLiveSession(quizId, actType, settings);
}

function quickStartQuizFromLibrary(quizId) {
  openLaunchQuizModal('quiz', quizId);
}

async function startNewLiveSession(quizId, activityType = 'quiz', customSettings = null) {
  const quiz = appState.quizzes.find(q => q.id === quizId);
  if (!quiz) return;

  const settings = customSettings || {
    deliveryMethod: activityType === 'team' ? 'team_challenge' : 'instant_feedback',
    requireNames: true,
    shuffle: true,
    shuffleAnswers: true,
    instantFeedback: true,
    showFinalScore: true,
    oneAttempt: false,
    timeLimitEnabled: false,
    timeLimitMinutes: 15,
    activityMonitoring: false,
    restrictionsEnabled: false,
    blockCopyPaste: false,
    accessPasscode: '',
    teacherPacedIndex: 0
  };

  const rawQuizTitle = String(quiz.title || '').trim();
  const cleanQuizTitle = rawQuizTitle.replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || rawQuizTitle;
  if (cleanQuizTitle && cleanQuizTitle !== quiz.title) {
    quiz.title = cleanQuizTitle;
  }

  const targetRoom = getTabRoomCode();
  const newSession = {
    id: 'SESS_' + Date.now(),
    roomCode: targetRoom,
    quizId: quiz.id,
    quizTitle: quiz.title,
    trainerUsername: getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME,
    activityType: activityType,
    status: 'active',
    settings: settings,
    startedAt: new Date().toISOString()
  };

  if (!appState.activeSessionsByRoom || typeof appState.activeSessionsByRoom !== 'object') {
    appState.activeSessionsByRoom = {};
  }
  appState.activeSessionsByRoom[targetRoom] = newSession;
  appState.activeSession = newSession;
  saveAppState();
  renderQuizLibrary();
  updateRoomBadges();
  switchTab('live');
  ensureSupabaseLiveSubscription();
  showToast(`🚀 เปิดห้องสอบ "${quiz.title}" ในห้อง ${newSession.roomCode} แบบ Real-time เรียบร้อยแล้ว!`);

  await compactAllPendingOptionImagesInQuiz(quiz);
  const needsQuizSave = quiz._cloudSyncedFingerprint !== computeQuizSyncFingerprint(quiz);

  if (isSupabaseConfigured()) {
    await Promise.all([
      startSessionInSupabase(newSession),
      needsQuizSave ? ensureQuizSyncedToCloud(quiz, { force: true }) : Promise.resolve()
    ]);
    broadcastRealtimeLiveEvent(targetRoom, 'session_update', { session: newSession });
    triggerAppsScriptSyncFromSupabase(false, { session_id: newSession.id, quiz_id: quiz.id });
  } else if (appSettings.gasWebAppUrl) {
    if (needsQuizSave) {
      await Promise.all([
        callGoogleScript({ action: 'startSession', session: newSession }),
        ensureQuizSyncedToCloud(quiz, { force: true })
      ]);
    } else {
      await callGoogleScript({ action: 'startSession', session: newSession });
    }
  }
}

function launchExitTicket() {
  const ownerId = getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME;
  const exitQuizId = 'QUIZ_EXIT_TICKET_' + ownerId.replace(/[^a-zA-Z0-9]/g, '_');
  let exitQuiz = appState.quizzes.find(q => q.id === exitQuizId);
  if (!exitQuiz) {
    exitQuiz = {
      id: exitQuizId,
      title: 'Exit Ticket (ประเมินความเข้าใจหลังการอบรม)',
      subject: 'ประเมินผลท้ายการอบรม',
      createdBy: ownerId,
      shareCode: 'HANA-EXIT01',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      questions: [
        {
          id: 'EX1',
          type: 'MC',
          text: 'วันนี้คุณเข้าใจเนื้อหาการอบรมมากน้อยเพียงใด?',
          options: ['A. เข้าใจดีมาก', 'B. เข้าใจพอสมควร', 'C. ยังสงสัยบางจุด', 'D. ไม่เข้าใจเลย'],
          correctAnswer: 'A',
          points: 1
        },
        {
          id: 'EX2',
          type: 'SA',
          text: 'สิ่งที่ได้เรียนรู้ในวันนี้คืออะไร?',
          options: [],
          correctAnswer: '',
          points: 1
        },
        {
          id: 'EX3',
          type: 'SA',
          text: 'คำตอบสำหรับโจทย์ที่วิทยากรตั้งไว้คืออะไร?',
          options: [],
          correctAnswer: '',
          points: 1
        }
      ]
    };
    appState.quizzes.push(exitQuiz);
  }
  startNewLiveSession(exitQuizId, 'exit_ticket');
}

function launchQuickQuestion(qType) {
  const typeLabel = qType === 'MC' ? 'Multiple Choice' : (qType === 'TF' ? 'True / False' : 'Short Answer');
  const customAnswer = prompt(`เริ่มคำถามด่วน (${typeLabel}) ในห้อง ${appSettings.roomCode} - ระบุเฉลย (เว้นว่างได้):`, qType === 'MC' ? 'A' : (qType === 'TF' ? 'True' : ''));
  if (customAnswer === null) return;

  const quickQuiz = {
    id: 'QUIZ_QUICK_' + Date.now(),
    title: `Quick Question (${typeLabel})`,
    subject: 'Quick Question',
    createdBy: getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME,
    shareCode: 'HANA-QUICK',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    questions: [
      {
        id: 'QQ_1',
        type: qType,
        text: `คำถามด่วนจากผู้คุมสอบ (${typeLabel})`,
        options: qType === 'MC' ? ['A', 'B', 'C', 'D'] : (qType === 'TF' ? ['True', 'False'] : []),
        correctAnswer: customAnswer.trim() || (qType === 'MC' ? 'A' : 'True'),
        points: 1
      }
    ]
  };
  appState.quizzes.unshift(quickQuiz);
  startNewLiveSession(quickQuiz.id, 'quick');
}

// ================= LIVE RESULTS VIEW (ACTIVE + IMAGE 4 EMPTY STATE) =================
function extractNumericEmpId(resp) {
  const nameStr = String(resp?.studentName || '').trim();
  const idStr = String(resp?.studentId || '').trim();
  // ดึงรหัสพนักงานตัวเลขจากต้นชื่อ เช่น "056894 ธนัช ยอดวงค์" -> 56894
  const mName = nameStr.match(/^0*(\d+)/);
  if (mName) return { hasNum: true, num: Number(mName[1]) };
  // หรือดึงจาก studentId เช่น "EMP_56894"
  const mId = idStr.match(/(\d+)/);
  if (mId) return { hasNum: true, num: Number(mId[1]) };
  return { hasNum: false, num: Number.MAX_SAFE_INTEGER };
}

function getResponseEmployeeKey(resp) {
  const info = extractNumericEmpId(resp);
  if (info.hasNum) return 'EMP:' + info.num;
  const idStr = String(resp?.studentId || '').trim().toLowerCase();
  if (idStr) return 'ID:' + idStr;
  return 'NAME:' + String(resp?.studentName || '').trim().toLowerCase();
}

function compareStudentsByEmpIdAsc(a, b) {
  const infoA = extractNumericEmpId(a);
  const infoB = extractNumericEmpId(b);
  if (infoA.hasNum && infoB.hasNum) {
    if (infoA.num !== infoB.num) return infoA.num - infoB.num;
  } else if (infoA.hasNum !== infoB.hasNum) {
    return infoA.hasNum ? -1 : 1;
  }
  const keyA = getResponseEmployeeKey(a);
  const keyB = getResponseEmployeeKey(b);
  if (keyA !== keyB) {
    return String(a?.studentName || '').localeCompare(String(b?.studentName || ''), 'th', { numeric: true });
  }
  // กรณีเป็นพนักงานคนเดียวกันที่สอบแก้ตัวหลายรอบ ให้เรียงจากรอบที่ 1 ลงมารอบที่ 2, 3... ตามลำดับเวลา
  const attA = Number(a?.attemptCount || 1);
  const attB = Number(b?.attemptCount || 1);
  if (attA !== attB) return attA - attB;
  const startCmp = String(a?.startedAt || '').localeCompare(String(b?.startedAt || ''));
  if (startCmp !== 0) return startCmp;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

function sortStudentResponsesAsc(list) {
  return (Array.isArray(list) ? list.slice() : []).sort(compareStudentsByEmpIdAsc);
}

function getResponsesForSession(session) {
  if (!session) return [];
  const clearedSet = new Set(appState.clearedSessionIds || []);
  const rawFiltered = (appState.responses || []).filter(r => {
    if (!r) return false;
    if (clearedSet.has(r.sessionId)) return false;
    if (String(r.sessionId) === String(session.id)) return true;
    // รองรับเฉพาะกรณีคำตอบจากห้องเดียวกันที่ส่งหลังเวลาเปิด session นี้
    const sameRoom = String(r.roomCode || '').toUpperCase() === String(session.roomCode || '').toUpperCase();
    if (sameRoom && !r.sessionId && session.startedAt && r.updatedAt && r.updatedAt >= session.startedAt) {
      return true;
    }
    return false;
  });
  // กรองแถวว่างซ้ำซ้อน (0 คำตอบ) ออกเฉพาะกรณีที่พนักงานคนนั้นมีแถวกำลังทำอื่นอยู่แล้ว แต่ถ้าเพิ่งเริ่มสอบแก้ตัวรอบใหม่ให้แสดงแถวรอบใหม่ได้ทันที
  const sorted = sortStudentResponsesAsc(rawFiltered);
  const byEmp = new Map();
  sorted.forEach(r => {
    const k = getResponseEmployeeKey(r);
    if (!byEmp.has(k)) byEmp.set(k, []);
    byEmp.get(k).push(r);
  });
  const cleaned = [];
  byEmp.forEach(rows => {
    rows.forEach((r, idx) => {
      const ansCnt = Object.keys(r.answers || {}).length;
      const isTrailingOrOnly = idx === rows.length - 1;
      if (ansCnt === 0 && !r.completed && !isTrailingOrOnly) return;
      cleaned.push(r);
    });
  });
  return sortStudentResponsesAsc(cleaned);
}

function getDeliveryMethodLabel(method) {
  const map = {
    instant_feedback: 'Instant Feedback',
    open_navigation: 'Open Navigation',
    teacher_paced: 'Teacher Paced',
    team_challenge: 'Team Challenge'
  };
  return map[method] || 'Instant Feedback';
}

function renderLiveResultsTable() {
  const emptyEl = document.getElementById('liveEmptyState');
  const activeEl = document.getElementById('liveActiveContent');
  const navCounter = document.getElementById('navOnlineCount');

  const session = appState.activeSession;
  if (!session || session.status === 'cleared' || !isSessionVisibleToCurrentTrainer(session)) {
    if (emptyEl) emptyEl.style.display = 'flex';
    if (activeEl) activeEl.style.display = 'none';
    if (navCounter) navCounter.textContent = '0';
    return;
  }

  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) {
    if (emptyEl) emptyEl.style.display = 'flex';
    if (activeEl) activeEl.style.display = 'none';
    if (navCounter) navCounter.textContent = '0';
    return;
  }

  if (emptyEl) emptyEl.style.display = 'none';
  if (activeEl) activeEl.style.display = 'block';

  document.getElementById('liveQuizTitle').textContent = quiz.title;
  const liveRoomPill = document.getElementById('liveRoomPill');
  if (liveRoomPill) liveRoomPill.textContent = 'ห้อง: ' + (session.roomCode || appSettings.roomCode);

  const methodPill = document.getElementById('liveMethodPill');
  const deliveryMethod = session.settings?.deliveryMethod || (session.activityType === 'team' ? 'team_challenge' : 'instant_feedback');
  if (methodPill) methodPill.textContent = getDeliveryMethodLabel(deliveryMethod);

  const statusPill = document.getElementById('liveStatusPill');
  const pauseText = document.getElementById('pauseBtnText');
  if (session.status === 'paused') {
    statusPill.textContent = '⏸ PAUSED';
    statusPill.style.background = '#fef3c7';
    statusPill.style.color = '#92400e';
    pauseText.textContent = 'Resume';
  } else if (session.status === 'finished') {
    statusPill.textContent = '☑ FINISHED';
    statusPill.style.background = '#e2e8f0';
    statusPill.style.color = '#334155';
    pauseText.textContent = 'Pause';
  } else {
    statusPill.textContent = '● LIVE';
    statusPill.style.background = '#dcfce7';
    statusPill.style.color = '#166534';
    pauseText.textContent = 'Pause';
  }

  const questions = quiz.questions || [];
  const responses = getResponsesForSession(session);
  const uniqueEmpCount = new Set(responses.map(r => getResponseEmployeeKey(r))).size;
  if (navCounter) navCounter.textContent = uniqueEmpCount;

  // Teacher Paced Controls Bar
  const tpBar = document.getElementById('teacherPacedBar');
  if (tpBar) {
    if (deliveryMethod === 'teacher_paced' && session.status !== 'finished') {
      tpBar.style.display = 'flex';
      const tpIdx = Math.min(Math.max(0, Number(session.settings?.teacherPacedIndex || 0)), Math.max(0, questions.length - 1));
      const tpLabel = document.getElementById('teacherPacedQuestionLabel');
      if (tpLabel && questions[tpIdx]) {
        tpLabel.textContent = `กำลังเปิดข้อที่ ${tpIdx + 1} / ${questions.length}: ${String(questions[tpIdx].text || '').substring(0, 75)}`;
      }
    } else {
      tpBar.style.display = 'none';
    }
  }

  // Team Challenge Live Progress Bar
  const tcBar = document.getElementById('teamChallengeBar');
  if (tcBar) {
    if (deliveryMethod === 'team_challenge') {
      tcBar.style.display = 'block';
      const teamColors = {
        'Blue Team': '#2563eb',
        'Green Team': '#16a34a',
        'Orange Team': '#ea580c',
        'Purple Team': '#7c3aed'
      };
      const teamMap = {};
      Object.keys(teamColors).forEach(t => teamMap[t] = { sumPct: 0, count: 0 });
      responses.forEach(r => {
        const t = r.teamName || 'Blue Team';
        if (!teamMap[t]) teamMap[t] = { sumPct: 0, count: 0 };
        teamMap[t].sumPct += Number(r.percent || 0);
        teamMap[t].count += 1;
      });
      tcBar.innerHTML = `
        <div style="font-weight:700;font-size:0.9rem;color:#1e293b;margin-bottom:10px;">🚀 Team Challenge Live Progress</div>
        <div style="display:grid;gap:8px;">
          ${Object.entries(teamMap).map(([teamName, info]) => {
            const avg = info.count > 0 ? Math.round(info.sumPct / info.count) : 0;
            const color = teamColors[teamName] || '#0284c7';
            return `
              <div style="display:grid;grid-template-columns:130px 1fr 64px;align-items:center;gap:10px;font-size:0.84rem;">
                <span style="font-weight:700;color:${color};">${escapeHtml(teamName)} (${info.count})</span>
                <div style="height:14px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
                  <div style="height:100%;width:${avg}%;background:${color};transition:width 0.3s;border-radius:999px;"></div>
                </div>
                <span style="font-weight:700;text-align:right;color:#334155;">${avg}%</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else {
      tcBar.style.display = 'none';
    }
  }

  const showNames = document.getElementById('toggleShowNames')?.checked ?? true;
  const showResponses = document.getElementById('toggleShowResponses')?.checked ?? true;
  const showResults = document.getElementById('toggleShowResults')?.checked ?? true;

  renderLiveTopLeaderboard(responses, { showNames, showResults });

  renderMatrixIntoElements(
    document.getElementById('liveTableHead'),
    document.getElementById('liveTableBody'),
    questions,
    responses,
    {
      showNames,
      showResponses,
      showResults,
      showMonitoringBadge: Boolean(session.settings?.activityMonitoring),
      contextType: 'live',
      passCriteria: quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80
    }
  );
}

function formatDurationThaiShort(ms) {
  const sec = Math.max(1, Math.round(Number(ms || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s} วิ`;
  return s > 0 ? `${m} นาที ${s} วิ` : `${m} นาที`;
}

function renderLiveTopLeaderboard(responses, opts = {}) {
  const bar = document.getElementById('liveTopLeaderboardBar');
  if (!bar) return;
  const { showNames = true, showResults = true } = opts;

  const list = Array.isArray(responses) ? responses.filter(r => r && (r.completed || Object.keys(r.answers || {}).length > 0)) : [];
  if (!showResults || list.length === 0) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  // จัดอันดับ: 1) ผู้ที่สอบเสร็จแล้วมาก่อน 2) คะแนน % สูงสุด 3) จำนวนข้อถูก 4) ใช้เวลาน้อยที่สุด (เร็วที่สุด) 5) เวลาส่งก่อน
  const ranked = list.slice().sort((a, b) => {
    const compDiff = (b.completed ? 1 : 0) - (a.completed ? 1 : 0);
    if (compDiff !== 0) return compDiff;
    const pctDiff = Number(b.percent || 0) - Number(a.percent || 0);
    if (pctDiff !== 0) return pctDiff;
    const scoreDiff = Number(b.score || 0) - Number(a.score || 0);
    if (scoreDiff !== 0) return scoreDiff;
    const elA = Number(a.elapsedMs || 0) > 0 ? Number(a.elapsedMs) : Number.MAX_SAFE_INTEGER;
    const elB = Number(b.elapsedMs || 0) > 0 ? Number(b.elapsedMs) : Number.MAX_SAFE_INTEGER;
    if (elA !== elB) return elA - elB;
    return String(a.finishedAt || a.updatedAt || '').localeCompare(String(b.finishedAt || b.updatedAt || ''));
  });

  // เก็บเฉพาะรอบที่ดีที่สุดของพนักงานแต่ละคน ไม่ให้คนเดียวที่สอบหลายรอบขึ้นซ้ำบนแท่น Top 1-3
  const seenEmpKeys = new Set();
  const uniqueRanked = [];
  ranked.forEach(r => {
    const k = getResponseEmployeeKey(r);
    if (!seenEmpKeys.has(k)) {
      seenEmpKeys.add(k);
      uniqueRanked.push(r);
    }
  });

  const top3 = uniqueRanked.slice(0, 3);
  const trophies = ['🏆', '🥈', '🥉'];
  const rankTitles = ['อันดับ 1 (สูงสุด & เร็วสุด)', 'อันดับ 2', 'อันดับ 3'];

  bar.style.display = 'block';
  bar.innerHTML = `
    <div class="live-leaderboard-title">
      <span>🏆</span>
      <span>Top 1–3 คะแนนสูงสุด &amp; ทำข้อสอบเร็วที่สุด</span>
    </div>
    <div class="live-leaderboard-grid">
      ${top3.map((r, i) => {
        const idxInOrig = responses.indexOf(r);
        const displayName = showNames ? (r.studentName || '-') : `Examinee #${idxInOrig + 1}`;
        const pct = Number(r.percent || 0);
        const timeText = Number(r.elapsedMs || 0) > 0
          ? `⏱ ${formatDurationThaiShort(r.elapsedMs)}`
          : (r.completed ? '✓ ส่งแล้ว' : '⏳ กำลังทำ');
        return `
          <div class="live-top-card rank-${i + 1}">
            <div class="live-top-trophy">${trophies[i]}</div>
            <div class="live-top-info">
              <div class="live-top-rank-label">${rankTitles[i]}</div>
              <div class="live-top-name" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</div>
              <div class="live-top-meta">
                <span style="font-weight:700;color:#16a34a;">${pct}%</span>
                <span>•</span>
                <span>${timeText}</span>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderMatrixIntoElements(thead, tbody, questions, responses, opts = {}) {
  if (!thead || !tbody) return;
  const {
    showNames = true,
    showResponses = true,
    showResults = true,
    showMonitoringBadge = false,
    contextType = 'live',
    passCriteria = 80
  } = opts;
  const sortedResponses = sortStudentResponsesAsc(responses);

  // นับจำนวนรอบสอบของพนักงานแต่ละคน เพื่อแสดงป้ายกำกับ ครั้งที่ 1 / แก้ตัวครั้งที่ 2, 3... เรียงลงมาด้านล่าง
  const empRowTotals = new Map();
  sortedResponses.forEach(r => {
    const k = getResponseEmployeeKey(r);
    empRowTotals.set(k, (empRowTotals.get(k) || 0) + 1);
  });
  const empRowRunningIdx = new Map();

  const qHeadersHtml = (questions || []).map((q, idx) =>
    `<th class="q-col-header color-${idx % 5}" onclick="openLiveQuestionHeaderModal('${contextType}', ${idx})" title="คลิกเพื่อดูโจทย์และสถิติข้อที่ ${idx + 1}: ${escapeHtml(q.text)}">${idx + 1}</th>`
  ).join('');

  thead.innerHTML = `
    <tr>
      <th class="col-name">รหัส / NAME ▲</th>
      <th class="col-score">SCORE %</th>
      ${qHeadersHtml}
    </tr>
  `;

  const rowsHtml = sortedResponses.map((resp, rIdx) => {
    const empKey = getResponseEmployeeKey(resp);
    const seqInList = (empRowRunningIdx.get(empKey) || 0) + 1;
    empRowRunningIdx.set(empKey, seqInList);
    const totalRowsForEmp = empRowTotals.get(empKey) || 1;
    const attNum = totalRowsForEmp > 1 ? seqInList : Math.max(1, Number(resp.attemptCount || 1));

    const displayName = showNames ? escapeHtml(resp.studentName) : `Examinee #${rIdx + 1}`;
    const pctNum = Number(resp.percent || 0);
    const isRowPassed = pctNum >= Number(passCriteria || 80);
    const displayScore = showResults ? `${pctNum}%` : '—';
    const scoreColor = !showResults
      ? '#475569'
      : (resp.completed ? (isRowPassed ? '#15803d' : '#b91c1c') : '#0369a1');

    let attemptBadgeHtml = '';
    if (totalRowsForEmp > 1 || attNum > 1) {
      if (attNum === 1) {
        attemptBadgeHtml = `<span class="attempt-badge-pill ${isRowPassed && resp.completed ? 'att-passed' : 'att-first'}">ครั้งที่ 1${isRowPassed && resp.completed ? ' ✓' : ''}</span>`;
      } else if (isRowPassed && resp.completed) {
        attemptBadgeHtml = `<span class="attempt-badge-pill att-passed">แก้ตัวครั้งที่ ${attNum} ✓</span>`;
      } else {
        attemptBadgeHtml = `<span class="attempt-badge-pill att-retry">แก้ตัวครั้งที่ ${attNum}</span>`;
      }
    }

    const switches = Number(resp.tabSwitches || 0);
    const monBadge = (showMonitoringBadge && switches > 0)
      ? `<span title="สลับหน้าจอ ${switches} ครั้ง" style="background:#fee2e2;color:#b91c1c;font-size:0.7rem;padding:1px 5px;border-radius:4px;font-weight:700;">⚠ ${switches}</span>`
      : '';

    const respLookupToken = escapeHtml(String(resp.id || ('IDX_' + rIdx)));

    const cellsHtml = (questions || []).map((q, qIdx) => {
      const ansObj = resp.answers ? resp.answers[qIdx] : null;
      const clickAttr = `onclick="openLiveAnswerInspectModal('${contextType}', '${respLookupToken}', ${qIdx})" title="คลิกเพื่อดูโจทย์และคำตอบข้อที่ ${qIdx + 1}"`;
      if (!ansObj || ansObj.value === undefined || ansObj.value === '') {
        return `<td class="ans-cell empty" ${clickAttr}></td>`;
      }
      if (!showResponses) {
        return `<td class="ans-cell answered-neutral" ${clickAttr}>•••</td>`;
      }
      const valText = escapeHtml(String(ansObj.value));
      if (!showResults) {
        return `<td class="ans-cell answered-neutral" ${clickAttr}>${valText}</td>`;
      }
      const isCorrect = Boolean(ansObj.isCorrect);
      const cellClass = isCorrect ? 'correct' : 'wrong';
      const icon = isCorrect ? '✓' : '✕';
      return `<td class="ans-cell ${cellClass}" ${clickAttr}>${icon} ${valText}</td>`;
    }).join('');

    return `
      <tr>
        <td class="sticky-name-col">
          <div class="student-name-cell">
            <span class="online-dot-green" style="background:${resp.completed ? (isRowPassed ? '#22c55e' : '#f59e0b') : '#38bdf8'};"></span>
            <span>${displayName}</span>
            ${attemptBadgeHtml}
            ${monBadge}
          </div>
        </td>
        <td class="student-score-cell sticky-score-col" style="color:${scoreColor};">${displayScore}</td>
        ${cellsHtml}
      </tr>
    `;
  }).join('');

  const totalRows = sortedResponses.length;
  const uniqueStudents = empRowTotals.size;
  const totalLabel = totalRows > uniqueStudents
    ? `${uniqueStudents} คน (${totalRows} รอบ) &nbsp; Class Total`
    : `${totalRows} &nbsp; Class Total`;

  const classTotalCells = (questions || []).map((q, qIdx) => {
    if (totalRows === 0 || !showResults) return `<td>0%</td>`;
    let correctCount = 0;
    sortedResponses.forEach(r => {
      if (r.answers && r.answers[qIdx] && r.answers[qIdx].isCorrect) {
        correctCount++;
      }
    });
    const pct = Math.round((correctCount / totalRows) * 100);
    return `<td onclick="openLiveQuestionHeaderModal('${contextType}', ${qIdx})" style="cursor:pointer;" title="คลิกดูสรุปโจทย์ข้อที่ ${qIdx + 1}">${pct}%</td>`;
  }).join('');

  tbody.innerHTML = rowsHtml + `
    <tr class="class-total-row">
      <td colspan="2" class="sticky-total-col">${totalLabel}</td>
      ${classTotalCells}
    </tr>
  `;
}

let liveInspectState = {
  contextType: 'live',
  respToken: '',
  qIdx: 0
};

function resolveInspectDataset(contextType) {
  if (contextType === 'report') {
    const report = getReportById(currentReportDetailId);
    if (!report) return null;
    return {
      title: report.quizTitle || 'Report',
      passCriteria: Number(report.passRateThreshold ?? 80),
      questions: report.questions || [],
      responses: sortStudentResponsesAsc(report.responses || []),
      showNames: document.getElementById('reportToggleShowNames')?.checked ?? true
    };
  }
  const session = appState.activeSession;
  if (!session) return null;
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) return null;
  return {
    title: quiz.title || 'Live Results',
    passCriteria: quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80,
    questions: quiz.questions || [],
    responses: sortStudentResponsesAsc(getResponsesForSession(session)),
    showNames: document.getElementById('toggleShowNames')?.checked ?? true
  };
}

function openLiveAnswerInspectModal(contextType, respToken, qIdx) {
  const ds = resolveInspectDataset(contextType);
  if (!ds || !ds.questions.length) return;

  let targetIdx = ds.responses.findIndex(r => String(r.id || '') === String(respToken));
  if (targetIdx === -1 && String(respToken).startsWith('IDX_')) {
    targetIdx = Number(String(respToken).replace('IDX_', '')) || 0;
  }
  if (targetIdx < 0 || targetIdx >= ds.responses.length) return;

  const resp = ds.responses[targetIdx];
  const safeQIdx = Math.min(Math.max(0, Number(qIdx) || 0), ds.questions.length - 1);
  liveInspectState = {
    contextType,
    respToken: String(resp.id || ('IDX_' + targetIdx)),
    qIdx: safeQIdx
  };

  const q = ds.questions[safeQIdx];
  const ansObj = resp.answers ? resp.answers[safeQIdx] : null;
  const hasAnswered = Boolean(ansObj && ansObj.value !== undefined && String(ansObj.value) !== '');
  const isCorrect = Boolean(hasAnswered && ansObj.isCorrect);
  const stuVal = hasAnswered ? String(ansObj.value).trim() : '';

  // คำนวณรอบที่เท่าไรของพนักงานคนนี้
  const empKey = getResponseEmployeeKey(resp);
  const sameEmpRows = ds.responses.filter(r => getResponseEmployeeKey(r) === empKey);
  const seqNum = sameEmpRows.indexOf(resp) + 1;
  const attNum = Math.max(seqNum, sameEmpRows.length > 1 ? seqNum : Number(resp.attemptCount || 1));
  const attLabel = (sameEmpRows.length > 1 || attNum > 1)
    ? (attNum === 1 ? ' (ครั้งที่ 1)' : ` (แก้ตัวครั้งที่ ${attNum})`)
    : '';

  const stuDisplayName = ds.showNames ? (resp.studentName || '-') : `Examinee #${targetIdx + 1}`;
  const titleEl = document.getElementById('liveInspectModalTitle');
  const subEl = document.getElementById('liveInspectModalSubtitle');
  const bodyEl = document.getElementById('liveInspectModalBody');
  if (!bodyEl) return;

  if (titleEl) {
    titleEl.textContent = `👤 ${stuDisplayName}${attLabel}`;
  }
  if (subEl) {
    const totalAns = Object.keys(resp.answers || {}).length;
    subEl.textContent = `${ds.title} • คะแนนรวมรอบนี้: ${resp.score || 0}/${ds.questions.length} ข้อ (${resp.percent || 0}%) • ตอบแล้ว ${totalAns}/${ds.questions.length} ข้อ`;
  }

  // แถบปุ่มหมายเลขข้อทั้งหมดของพนักงานคนนี้ (คลิกข้ามไปดูข้อไหนก็ได้ทันที)
  const pillsHtml = ds.questions.map((_, i) => {
    const a = resp.answers ? resp.answers[i] : null;
    const answered = Boolean(a && a.value !== undefined && String(a.value) !== '');
    const cls = !answered ? '' : (a.isCorrect ? 'is-right' : 'is-wrong');
    const activeCls = i === safeQIdx ? 'is-active' : '';
    return `<button type="button" class="inspect-q-pill ${cls} ${activeCls}" onclick="jumpToLiveAnswerInspectQuestion(${i})" title="ดูข้อที่ ${i + 1}">${i + 1}</button>`;
  }).join('');

  const statusBannerHtml = !hasAnswered
    ? `<span class="soc-code-pill" style="background:#f1f5f9;color:#475569;padding:5px 12px;border-radius:999px;font-size:0.84rem;">⏳ ยังไม่ได้ตอบข้อนี้</span>`
    : (isCorrect
      ? `<span class="soc-code-pill" style="background:#dcfce7;color:#166534;padding:5px 12px;border-radius:999px;font-size:0.84rem;">✅ ตอบถูก (+${Number(q.points || 1)} คะแนน)</span>`
      : `<span class="soc-code-pill" style="background:#fee2e2;color:#991b1b;padding:5px 12px;border-radius:999px;font-size:0.84rem;">❌ ตอบผิด (เลือก ${escapeHtml(stuVal)} • เฉลยคือ ${escapeHtml(String(q.correctAnswer || '-'))})</span>`);

  const qImgSrc = q.imageUrl ? getDisplayImageUrl(q.imageUrl) : '';
  const qImageHtml = qImgSrc ? `
    <div style="margin-top:12px;text-align:center;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:10px;">
      <img src="${escapeHtml(qImgSrc)}" alt="รูปประกอบโจทย์ข้อที่ ${safeQIdx + 1}"
        onclick="openImageLightbox('${escapeHtml(qImgSrc)}')"
        style="max-width:100%;max-height:240px;object-fit:contain;border-radius:8px;cursor:zoom-in;" />
      <div style="font-size:0.74rem;color:#64748b;margin-top:4px;">🔍 คลิกรูปภาพเพื่อขยายขนาดเต็ม</div>
    </div>
  ` : '';

  let choicesComparisonHtml = '';
  if (q.type === 'MC') {
    const optImgs = Array.isArray(q.optionImages) ? q.optionImages : [];
    const expectedLetter = String(q.correctAnswer || 'A').trim().toUpperCase().charAt(0);
    const chosenLetter = stuVal.toUpperCase().charAt(0);
    choicesComparisonHtml = `
      <div class="inspect-choice-list">
        ${(q.options || []).map((optText, oIdx) => {
          const letter = getChoiceLetter(oIdx);
          const cleanText = stripChoicePrefix(optText);
          const optImgSrc = optImgs[oIdx] ? getDisplayImageUrl(optImgs[oIdx]) : '';
          const isExpected = letter === expectedLetter;
          const isChosen = hasAnswered && letter === chosenLetter;
          let cardCls = '';
          let tagBadge = '';
          if (isChosen && isExpected) {
            cardCls = 'is-correct-choice';
            tagBadge = `<span class="soc-code-pill" style="background:#16a34a;color:#fff;font-size:0.74rem;">✅ คำตอบที่พนักงานเลือก (ถูกต้อง)</span>`;
          } else if (isChosen && !isExpected) {
            cardCls = 'is-wrong-selected';
            tagBadge = `<span class="soc-code-pill" style="background:#dc2626;color:#fff;font-size:0.74rem;">❌ คำตอบที่พนักงานเลือก (ผิด)</span>`;
          } else if (isExpected) {
            cardCls = 'is-correct-choice';
            tagBadge = `<span class="soc-code-pill" style="background:#dcfce7;color:#166534;border:1px solid #86efac;font-size:0.74rem;">🎯 เฉลยที่ถูกต้อง</span>`;
          }
          return `
            <div class="inspect-choice-card ${cardCls}">
              <div class="inspect-choice-letter">${letter}</div>
              <div style="flex:1;min-width:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <div style="font-size:0.95rem;font-weight:${isExpected || isChosen ? '700' : '500'};color:#0f172a;">
                    ${cleanText ? escapeHtml(cleanText) : `<span style="color:#64748b;">ตัวเลือก ${letter}</span>`}
                  </div>
                  ${tagBadge}
                </div>
                ${optImgSrc ? `
                  <div>
                    <img src="${escapeHtml(optImgSrc)}" alt="รูปตัวเลือก ${letter}" class="inspect-choice-img"
                      onclick="openImageLightbox('${escapeHtml(optImgSrc)}')" />
                  </div>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else if (q.type === 'TF') {
    const tfList = [
      { letter: 'T', value: 'True', label: 'True (ถูก)' },
      { letter: 'F', value: 'False', label: 'False (ผิด)' }
    ];
    choicesComparisonHtml = `
      <div class="inspect-choice-list">
        ${tfList.map(item => {
          const isExpected = String(q.correctAnswer || '').trim().toLowerCase() === item.value.toLowerCase();
          const isChosen = hasAnswered && stuVal.toLowerCase() === item.value.toLowerCase();
          let cardCls = '';
          let tagBadge = '';
          if (isChosen && isExpected) {
            cardCls = 'is-correct-choice';
            tagBadge = `<span class="soc-code-pill" style="background:#16a34a;color:#fff;font-size:0.74rem;">✅ คำตอบที่พนักงานเลือก (ถูกต้อง)</span>`;
          } else if (isChosen && !isExpected) {
            cardCls = 'is-wrong-selected';
            tagBadge = `<span class="soc-code-pill" style="background:#dc2626;color:#fff;font-size:0.74rem;">❌ คำตอบที่พนักงานเลือก (ผิด)</span>`;
          } else if (isExpected) {
            cardCls = 'is-correct-choice';
            tagBadge = `<span class="soc-code-pill" style="background:#dcfce7;color:#166534;border:1px solid #86efac;font-size:0.74rem;">🎯 เฉลยที่ถูกต้อง</span>`;
          }
          return `
            <div class="inspect-choice-card ${cardCls}">
              <div class="inspect-choice-letter">${item.letter}</div>
              <div style="flex:1;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span style="font-size:0.95rem;font-weight:700;color:#0f172a;">${item.label}</span>
                ${tagBadge}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    choicesComparisonHtml = `
      <div class="inspect-choice-list">
        <div class="inspect-choice-card ${!hasAnswered ? '' : (isCorrect ? 'is-correct-choice' : 'is-wrong-selected')}">
          <div style="flex:1;">
            <div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:4px;">คำตอบของพนักงาน:</div>
            <div style="font-size:1rem;font-weight:700;color:#0f172a;">${hasAnswered ? escapeHtml(stuVal) : '(ยังไม่ได้ตอบ)'}</div>
          </div>
        </div>
        <div class="inspect-choice-card is-correct-choice">
          <div style="flex:1;">
            <div style="font-size:0.8rem;font-weight:700;color:#166534;margin-bottom:4px;">🎯 เฉลยที่ถูกต้อง:</div>
            <div style="font-size:1rem;font-weight:700;color:#14532d;">${escapeHtml(String(q.correctAnswer || '-'))}</div>
          </div>
        </div>
      </div>
    `;
  }

  const wrongIndices = ds.questions
    .map((_, idx) => idx)
    .filter(idx => resp.answers && resp.answers[idx] && resp.answers[idx].value !== '' && !resp.answers[idx].isCorrect);

  bodyEl.innerHTML = `
    <div class="inspect-q-pills-strip">${pillsHtml}</div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="soc-code-pill" style="background:#1e40af;color:#fff;font-size:0.86rem;padding:4px 12px;">ข้อที่ ${safeQIdx + 1} / ${ds.questions.length}</span>
        ${statusBannerHtml}
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        ${wrongIndices.length > 0 ? `<button type="button" class="btn-outline" style="padding:5px 10px;font-size:0.78rem;color:#b91c1c;border-color:#fca5a5;background:#fef2f2;" onclick="jumpNextWrongLiveAnswer()">✕ ข้อที่ผิดถัดไป (${wrongIndices.length})</button>` : ''}
        <button type="button" class="btn-outline" style="padding:5px 11px;font-size:0.8rem;" onclick="navLiveAnswerInspectQuestion(-1)" ${safeQIdx <= 0 ? 'disabled' : ''}>◀ ข้อก่อนหน้า</button>
        <button type="button" class="btn-primary-blue" style="padding:5px 12px;font-size:0.8rem;" onclick="navLiveAnswerInspectQuestion(1)" ${safeQIdx >= ds.questions.length - 1 ? 'disabled' : ''}>ข้อถัดไป ▶</button>
      </div>
    </div>

    <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:12px;padding:14px 16px;margin-bottom:14px;">
      <div style="font-size:0.78rem;font-weight:700;color:#0284c7;margin-bottom:4px;">โจทย์คำถามข้อที่ ${safeQIdx + 1}</div>
      <div style="font-size:1.05rem;font-weight:700;color:#0f172a;line-height:1.55;white-space:pre-line;">${escapeHtml(q.text || '(ไม่มีข้อความโจทย์)')}</div>
      ${qImageHtml}
    </div>

    ${choicesComparisonHtml}

    ${q.explanation ? `
      <div style="margin-top:14px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 14px;font-size:0.86rem;color:#1e3a8a;">
        <b>💡 คำอธิบายเฉลย:</b> ${escapeHtml(q.explanation)}
      </div>
    ` : ''}
  `;

  openModal('liveAnswerDetailModal');
}

function jumpToLiveAnswerInspectQuestion(targetQIdx) {
  openLiveAnswerInspectModal(liveInspectState.contextType, liveInspectState.respToken, targetQIdx);
}

function navLiveAnswerInspectQuestion(delta) {
  openLiveAnswerInspectModal(liveInspectState.contextType, liveInspectState.respToken, liveInspectState.qIdx + delta);
}

function jumpNextWrongLiveAnswer() {
  const ds = resolveInspectDataset(liveInspectState.contextType);
  if (!ds) return;
  let targetIdx = ds.responses.findIndex(r => String(r.id || '') === String(liveInspectState.respToken));
  if (targetIdx === -1 && String(liveInspectState.respToken).startsWith('IDX_')) {
    targetIdx = Number(String(liveInspectState.respToken).replace('IDX_', '')) || 0;
  }
  const resp = ds.responses[targetIdx];
  if (!resp) return;
  const wrongList = ds.questions
    .map((_, idx) => idx)
    .filter(idx => resp.answers && resp.answers[idx] && resp.answers[idx].value !== '' && !resp.answers[idx].isCorrect);
  if (!wrongList.length) return;
  const nextWrong = wrongList.find(idx => idx > liveInspectState.qIdx) ?? wrongList[0];
  openLiveAnswerInspectModal(liveInspectState.contextType, liveInspectState.respToken, nextWrong);
}

function openLiveQuestionHeaderModal(contextType, qIdx) {
  const ds = resolveInspectDataset(contextType);
  if (!ds || !ds.questions.length) return;
  const safeQIdx = Math.min(Math.max(0, Number(qIdx) || 0), ds.questions.length - 1);
  const q = ds.questions[safeQIdx];

  let answeredTotal = 0;
  let correctTotal = 0;
  const choiceCounts = {};
  ds.responses.forEach(r => {
    const a = r.answers ? r.answers[safeQIdx] : null;
    if (a && a.value !== undefined && String(a.value) !== '') {
      answeredTotal++;
      if (a.isCorrect) correctTotal++;
      const key = String(a.value).trim().toUpperCase();
      choiceCounts[key] = (choiceCounts[key] || 0) + 1;
    }
  });
  const accuracyPct = answeredTotal > 0 ? Math.round((correctTotal / answeredTotal) * 100) : 0;

  const titleEl = document.getElementById('liveInspectModalTitle');
  const subEl = document.getElementById('liveInspectModalSubtitle');
  const bodyEl = document.getElementById('liveInspectModalBody');
  if (!bodyEl) return;

  if (titleEl) titleEl.textContent = `📋 โจทย์และสถิติคำตอบ ข้อที่ ${safeQIdx + 1} / ${ds.questions.length}`;
  if (subEl) subEl.textContent = `${ds.title} • ตอบถูก ${correctTotal}/${answeredTotal} รอบ (${accuracyPct}%)`;

  const qImgSrc = q.imageUrl ? getDisplayImageUrl(q.imageUrl) : '';
  const optImgs = Array.isArray(q.optionImages) ? q.optionImages : [];

  let optionsSummaryHtml = '';
  if (q.type === 'MC') {
    const exp = String(q.correctAnswer || 'A').trim().toUpperCase().charAt(0);
    optionsSummaryHtml = `
      <div class="inspect-choice-list">
        ${(q.options || []).map((optText, oIdx) => {
          const letter = getChoiceLetter(oIdx);
          const cleanText = stripChoicePrefix(optText);
          const optImgSrc = optImgs[oIdx] ? getDisplayImageUrl(optImgs[oIdx]) : '';
          const isExpected = letter === exp;
          const cnt = choiceCounts[letter] || 0;
          return `
            <div class="inspect-choice-card ${isExpected ? 'is-correct-choice' : ''}">
              <div class="inspect-choice-letter">${letter}</div>
              <div style="flex:1;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span style="font-weight:${isExpected ? '700' : '500'};color:#0f172a;">${cleanText ? escapeHtml(cleanText) : `ตัวเลือก ${letter}`}</span>
                  <div style="display:flex;align-items:center;gap:6px;">
                    ${isExpected ? `<span class="soc-code-pill" style="background:#16a34a;color:#fff;font-size:0.74rem;">🎯 เฉลยที่ถูกต้อง</span>` : ''}
                    <span class="soc-code-pill" style="background:#e2e8f0;color:#1e293b;font-size:0.76rem;">เลือก ${cnt} คน</span>
                  </div>
                </div>
                ${optImgSrc ? `<div><img src="${escapeHtml(optImgSrc)}" class="inspect-choice-img" onclick="openImageLightbox('${escapeHtml(optImgSrc)}')" /></div>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    optionsSummaryHtml = `
      <div class="inspect-choice-card is-correct-choice">
        <div>
          <div style="font-size:0.8rem;font-weight:700;color:#166534;">🎯 เฉลยที่ถูกต้อง:</div>
          <div style="font-size:1rem;font-weight:700;color:#14532d;margin-top:2px;">${escapeHtml(String(q.correctAnswer || '-'))}</div>
        </div>
      </div>
    `;
  }

  bodyEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
      <span class="soc-code-pill" style="background:#dcfce7;color:#166534;padding:5px 12px;">อัตราตอบถูกข้อนี้: ${accuracyPct}% (${correctTotal}/${answeredTotal})</span>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn-outline" style="padding:5px 11px;font-size:0.8rem;" onclick="openLiveQuestionHeaderModal('${contextType}', ${safeQIdx - 1})" ${safeQIdx <= 0 ? 'disabled' : ''}>◀ ข้อก่อนหน้า</button>
        <button type="button" class="btn-primary-blue" style="padding:5px 12px;font-size:0.8rem;" onclick="openLiveQuestionHeaderModal('${contextType}', ${safeQIdx + 1})" ${safeQIdx >= ds.questions.length - 1 ? 'disabled' : ''}>ข้อถัดไป ▶</button>
      </div>
    </div>
    <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:12px;padding:14px 16px;margin-bottom:14px;">
      <div style="font-size:0.78rem;font-weight:700;color:#0284c7;margin-bottom:4px;">โจทย์คำถามข้อที่ ${safeQIdx + 1}</div>
      <div style="font-size:1.05rem;font-weight:700;color:#0f172a;line-height:1.55;white-space:pre-line;">${escapeHtml(q.text || '')}</div>
      ${qImgSrc ? `<div style="margin-top:10px;text-align:center;"><img src="${escapeHtml(qImgSrc)}" onclick="openImageLightbox('${escapeHtml(qImgSrc)}')" style="max-width:100%;max-height:240px;object-fit:contain;border-radius:8px;cursor:zoom-in;" /></div>` : ''}
    </div>
    ${optionsSummaryHtml}
  `;
  openModal('liveAnswerDetailModal');
}

function teacherPaceMove(delta) {
  const session = appState.activeSession;
  if (!session) return;
  const quiz = appState.quizzes.find(q => q.id === session.quizId);
  if (!quiz) return;
  const cur = Number(session.settings?.teacherPacedIndex || 0);
  const next = Math.min(Math.max(0, cur + delta), Math.max(0, (quiz.questions || []).length - 1));
  if (!session.settings) session.settings = {};
  session.settings.teacherPacedIndex = next;
  saveAppState();
  if (isSupabaseConfigured()) {
    updateSessionStatusInSupabase(session.id, session.status, session.settings);
    broadcastRealtimeLiveEvent(session.roomCode, 'session_update', { session });
  }
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({
      action: 'updateSessionStatus',
      session_id: session.id,
      status: session.status,
      settings: session.settings
    });
  }
  showToast(`👨‍🏫 เปลี่ยนคำถามไปยังข้อที่ ${next + 1} แล้ว`);
}

function togglePauseActivity() {
  if (!appState.activeSession) return;
  appState.activeSession.status = appState.activeSession.status === 'paused' ? 'active' : 'paused';
  saveAppState();
  if (isSupabaseConfigured()) {
    updateSessionStatusInSupabase(appState.activeSession.id, appState.activeSession.status, appState.activeSession.settings);
    broadcastRealtimeLiveEvent(appState.activeSession.roomCode, 'session_update', { session: appState.activeSession });
  }
  if (appSettings.gasWebAppUrl) {
    callGoogleScript({
      action: 'updateSessionStatus',
      session_id: appState.activeSession.id,
      status: appState.activeSession.status
    });
  }
  showToast(appState.activeSession.status === 'paused' ? 'หยุดรับคำตอบชั่วคราว (Paused)' : 'เปิดรับคำตอบต่อแล้ว (Resumed)');
}

async function finishCurrentActivity() {
  const session = appState.activeSession;
  if (!session) return showToast('ยังไม่มีกิจกรรมที่กำลังเปิดสอบอยู่');

  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) return;

  const now = new Date().toISOString();
  const sessionResponses = sortStudentResponsesAsc(getResponsesForSession(session));
  const avgPct = sessionResponses.length > 0
    ? Math.round(sessionResponses.reduce((sum, r) => sum + Number(r.percent || 0), 0) / sessionResponses.length)
    : 0;
  const passThreshold = quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80;
  const passedCount = sessionResponses.filter(r => Number(r.percent || 0) >= passThreshold).length;
  const passRatePercent = sessionResponses.length > 0 ? Math.round((passedCount / sessionResponses.length) * 100) : 0;

  // สร้าง Report Snapshot เก็บถาวรในฐานข้อมูล Reports (เรียงรหัสพนักงานจากน้อยไปมากเรียบร้อย)
  const reportObj = {
    id: 'RPT_' + Date.now(),
    sessionId: session.id,
    roomCode: String(session.roomCode || appSettings.roomCode || 'THANAT01').toUpperCase(),
    quizId: quiz.id,
    quizTitle: quiz.title,
    quizSubject: quiz.subject || 'ทั่วไป',
    createdBy: session.trainerUsername || getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME,
    deliveryMethod: session.settings?.deliveryMethod || 'instant_feedback',
    settings: JSON.parse(JSON.stringify(session.settings || {})),
    startedAt: session.startedAt || now,
    finishedAt: now,
    passRateThreshold: passThreshold,
    passRatePercent: passRatePercent,
    questions: JSON.parse(JSON.stringify(quiz.questions || [])),
    responses: JSON.parse(JSON.stringify(sessionResponses)),
    avgPercent: avgPct
  };

  if (!Array.isArray(appState.reports)) appState.reports = [];
  const existingIdx = appState.reports.findIndex(rp => rp.sessionId === session.id);
  if (existingIdx !== -1) {
    appState.reports[existingIdx] = reportObj;
  } else {
    appState.reports.unshift(reportObj);
  }

  // ย้ายข้อมูลจากหน้า Live Results เข้าสู่ฐานข้อมูล Report ทันที (หน้า Live ว่างพร้อมเปิดสอบรอบถัดไป)
  if (!Array.isArray(appState.clearedSessionIds)) appState.clearedSessionIds = [];
  if (!appState.clearedSessionIds.includes(session.id)) {
    appState.clearedSessionIds.push(session.id);
  }
  const finishedSessionId = session.id;
  const finishedRoomCode = String(session.roomCode || getTabRoomCode()).toUpperCase();
  if (appState.activeSessionsByRoom && appState.activeSessionsByRoom[finishedRoomCode]) {
    delete appState.activeSessionsByRoom[finishedRoomCode];
  }
  appState.activeSession = null;
  appState.responses = (appState.responses || []).filter(r => String(r.sessionId) !== String(finishedSessionId));

  saveAppState();
  renderLiveResultsTable();
  renderQuizLibrary();

  // พาผู้ดูแลมายังหน้า Report Detail และเปิดหน้าต่างโหลดข้อสอบ/ผลสอบทันที
  switchTab('reports');
  openReportDetail(reportObj.id);
  openExportResultsModal();

  if (isSupabaseConfigured()) {
    showToast('⚡ กำลังบันทึกผลสอบลง Supabase และสั่ง Apps Script ซิงก์รายงานเข้า Google Sheet...');
    await Promise.all([
      saveReportToSupabase(reportObj),
      clearLiveSessionInSupabase(finishedSessionId, finishedRoomCode)
    ]);
    broadcastRealtimeLiveEvent(finishedRoomCode, 'session_update', {
      session: { id: finishedSessionId, roomCode: finishedRoomCode, status: 'cleared' }
    });
    if (appSettings.gasWebAppUrl) {
      triggerAppsScriptSyncFromSupabase(false, {
        session_id: finishedSessionId,
        quiz_id: quiz.id,
        include_reports: true,
        clear_session_id: finishedSessionId,
        room_code: finishedRoomCode
      }).then((syncRes) => {
        if (!syncRes || syncRes.status !== 'ok') {
          // Fallback กรณีผู้ใช้ยังไม่ได้ Deploy Code.gs ใหม่
          Promise.all([
            callGoogleScript({ action: 'saveReport', report: reportObj }),
            callGoogleScript({ action: 'clearLiveSession', session_id: finishedSessionId, room_code: finishedRoomCode })
          ]);
        }
      });
    }
    showToast('✅ จบการสอบ บันทึกลง Supabase และซิงก์รายงานเข้า Google Sheet เรียบร้อยแล้ว!');
  } else if (appSettings.gasWebAppUrl) {
    showToast('⏳ กำลังบันทึกผลสอบลงฐานข้อมูล Reports บน Google Sheets...');
    const [saveRes] = await Promise.all([
      callGoogleScript({ action: 'saveReport', report: reportObj }),
      callGoogleScript({ action: 'clearLiveSession', session_id: finishedSessionId, room_code: finishedRoomCode })
    ]);
    if (saveRes && saveRes.status === 'ok') {
      showToast('✅ จบการสอบและย้ายข้อมูลลงฐานข้อมูล Report เรียบร้อยแล้ว! กด Export Results เพื่อโหลด Excel / PDF ได้ทันที');
    } else {
      showToast('☑ บันทึกผลสอบเข้าสู่หน้า Reports เรียบร้อยแล้ว! (กด Export Results เพื่อโหลด Excel / PDF ได้ทันที)');
    }
  } else {
    showToast('✅ จบการสอบและย้ายข้อมูลลงหน้า Reports เรียบร้อยแล้ว! กด Export Results เพื่อโหลด Excel / PDF ได้ทันที');
  }
}

function clearLiveResultsAfterExport(sessionId) {
  if (!Array.isArray(appState.clearedSessionIds)) appState.clearedSessionIds = [];
  if (sessionId && !appState.clearedSessionIds.includes(sessionId)) {
    appState.clearedSessionIds.push(sessionId);
  }
  const active = appState.activeSession;
  if (active && (!sessionId || active.id === sessionId || active.status === 'finished')) {
    const clearedId = active.id;
    const clearedRoom = String(active.roomCode || getTabRoomCode()).toUpperCase();
    if (!appState.clearedSessionIds.includes(clearedId)) {
      appState.clearedSessionIds.push(clearedId);
    }
    if (appState.activeSessionsByRoom && appState.activeSessionsByRoom[clearedRoom]) {
      delete appState.activeSessionsByRoom[clearedRoom];
    }
    appState.activeSession = null;
    appState.responses = (appState.responses || []).filter(r =>
      r.sessionId !== clearedId && r.sessionId !== sessionId
    );
    if (isSupabaseConfigured()) {
      clearLiveSessionInSupabase(clearedId, clearedRoom);
      broadcastRealtimeLiveEvent(clearedRoom, 'session_update', {
        session: { id: clearedId, roomCode: clearedRoom, status: 'cleared' }
      });
    }
    if (appSettings.gasWebAppUrl) {
      callGoogleScript({ action: 'clearLiveSession', session_id: clearedId, room_code: clearedRoom });
    }
  } else if (sessionId) {
    appState.responses = (appState.responses || []).filter(r => r.sessionId !== sessionId);
    if (isSupabaseConfigured()) {
      clearLiveSessionInSupabase(sessionId, '');
    }
  }
  saveAppState();
  renderLiveResultsTable();
  renderQuizLibrary();
}

function openInviteStudentsModal() {
  updateRoomBadges();
  openModal('inviteModal');
}

// ปุ่มจำลองผู้เข้าสอบส่งข้อสอบจากมือถือแบบ Real-time
function simulateStudentSubmission() {
  const session = appState.activeSession;
  if (!session) return showToast('กรุณากดเปิดข้อสอบ (Launch) ก่อนจำลองผู้เข้าสอบ');
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) return;

  const sampleNames = [
    '056894 Thanat Y.',
    '082942 ทาริกา',
    '061204 กิตติพงศ์ ใจดี',
    '074318 พิมพ์ชนก รักเรียน',
    '059102 ธนกร เก่งมาก'
  ];
  const sampleTeams = ['Blue Team', 'Green Team', 'Orange Team', 'Purple Team'];

  const currentResps = getResponsesForSession(session);
  let targetResp = currentResps.find(r => Object.keys(r.answers || {}).length < quiz.questions.length);

  if (!targetResp) {
    const randomName = sampleNames[currentResps.length % sampleNames.length];
    targetResp = {
      id: 'RESP_' + Date.now(),
      sessionId: session.id,
      roomCode: session.roomCode,
      studentId: 'STU_' + Date.now(),
      studentName: randomName,
      teamName: sampleTeams[currentResps.length % sampleTeams.length],
      answers: {},
      score: 0,
      percent: 0,
      tabSwitches: 0,
      monitoringLog: [],
      updatedAt: new Date().toISOString()
    };
    appState.responses.push(targetResp);
  }

  // ตอบทีละข้อ (หรือหลายข้อเพื่อทดสอบง่ายขึ้น)
  const nextQIdx = Object.keys(targetResp.answers).length;
  const q = quiz.questions[nextQIdx];
  if (q) {
    const isLuckyCorrect = Math.random() > 0.2;
    let chosenVal = '';
    if (q.type === 'MC') {
      chosenVal = isLuckyCorrect ? String(q.correctAnswer || 'A') : (q.correctAnswer === 'A' ? 'B' : 'A');
    } else if (q.type === 'TF') {
      chosenVal = isLuckyCorrect ? String(q.correctAnswer || 'True') : (q.correctAnswer === 'True' ? 'False' : 'True');
    } else {
      chosenVal = isLuckyCorrect ? String(q.correctAnswer || 'โอห์ม') : 'โวลต์';
    }

    const correct = checkAnswerCorrectness(q, chosenVal);
    targetResp.answers[nextQIdx] = { value: chosenVal, isCorrect: correct };
    recalculateStudentScore(targetResp, quiz);
    targetResp.updatedAt = new Date().toISOString();
    saveAppState();
    syncStudentResponseToGoogleSheet(targetResp, quiz);
    showToast(`📱 ${targetResp.studentName} ส่งคำตอบข้อที่ ${nextQIdx + 1} แล้ว!`);
  }
}

// ================= STUDENT / EXAMINEE MOBILE QUIZ FLOW =================
function shuffleArrayCopy(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function stopStudentExamGuards() {
  if (currentStudent.timerInterval) {
    clearInterval(currentStudent.timerInterval);
    currentStudent.timerInterval = null;
  }
  currentStudent.monitoringActive = false;
  document.removeEventListener('visibilitychange', handleStudentVisibilityChange);
  document.removeEventListener('copy', handleStudentRestrictionBlock);
  document.removeEventListener('contextmenu', handleStudentRestrictionBlock);
}

function handleStudentRestrictionBlock(e) {
  if (!currentStudent.monitoringActive) return;
  const cfg = appState.activeSession?.settings || {};
  if (cfg.restrictionsEnabled && cfg.blockCopyPaste) {
    e.preventDefault();
    showToast('🚫 ระบบป้องกันการคัดลอกข้อความระหว่างทำข้อสอบ');
  }
}

function findActiveStudentResponseRow(session, stu) {
  if (!session || !stu) return null;
  if (stu.responseId) {
    const byId = (appState.responses || []).find(r => r && String(r.id) === String(stu.responseId));
    if (byId) return byId;
  }
  const matches = (appState.responses || []).filter(r =>
    r && String(r.sessionId) === String(session.id) && r.studentId === stu.id
  );
  return matches.length > 0 ? matches[matches.length - 1] : null;
}

function handleStudentVisibilityChange() {
  if (!currentStudent.monitoringActive) return;
  const session = appState.activeSession;
  if (!session?.settings?.activityMonitoring) return;
  if (document.hidden) {
    currentStudent.tabSwitches = (currentStudent.tabSwitches || 0) + 1;
    const ts = new Date().toLocaleTimeString('th-TH');
    if (!Array.isArray(currentStudent.monitoringLog)) currentStudent.monitoringLog = [];
    currentStudent.monitoringLog.push(`สลับหน้าจอออกเวลา ${ts}`);
    const resp = findActiveStudentResponseRow(session, currentStudent);
    if (resp) {
      resp.tabSwitches = currentStudent.tabSwitches;
      resp.monitoringLog = currentStudent.monitoringLog;
      saveAppState();
    }
  } else {
    showToast(`⚠️ Activity Monitoring: ตรวจพบการสลับหน้าจอ (${currentStudent.tabSwitches} ครั้ง)`);
  }
}

function startStudentTimer(minutes, resumeSeconds = 0) {
  if (currentStudent.timerInterval) clearInterval(currentStudent.timerInterval);
  currentStudent.remainingSeconds = resumeSeconds > 0
    ? Math.floor(resumeSeconds)
    : (Math.max(1, Number(minutes || 15)) * 60);
  const badge = document.getElementById('stuTimerBadge');
  const updateDisplay = () => {
    const m = Math.floor(currentStudent.remainingSeconds / 60);
    const s = currentStudent.remainingSeconds % 60;
    if (badge) {
      badge.style.display = 'inline-block';
      badge.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (currentStudent.remainingSeconds <= 60) {
        badge.style.background = '#fee2e2';
        badge.style.color = '#b91c1c';
      } else {
        badge.style.background = '#fef3c7';
        badge.style.color = '#92400e';
      }
    }
  };
  updateDisplay();
  currentStudent.timerInterval = setInterval(() => {
    currentStudent.remainingSeconds--;
    updateDisplay();
    // บันทึกเวลาที่เหลือลงเครื่องทุก 5 วินาทีเพื่อรองรับกรณีเน็ตหลุดแล้วกลับเข้ามาทำต่อ
    if (currentStudent.remainingSeconds > 0 && currentStudent.remainingSeconds % 5 === 0 && appState.activeSession) {
      saveStudentLocalProgress(appState.activeSession.id, currentStudent, false);
    }
    if (currentStudent.remainingSeconds <= 0) {
      clearInterval(currentStudent.timerInterval);
      currentStudent.timerInterval = null;
      showToast('⏰ หมดเวลาทำข้อสอบ! ระบบกำลังส่งคำตอบของคุณอัตโนมัติ');
      finishStudentExam();
    }
  }, 1000);
}

function syncStudentTeacherPacedIfActive() {
  const quizStep = document.getElementById('studentQuizStep');
  if (!quizStep || quizStep.style.display === 'none') return;
  const session = appState.activeSession;
  if (!session || session.settings?.deliveryMethod !== 'teacher_paced') return;
  const targetIdx = Number(session.settings?.teacherPacedIndex || 0);
  if (currentStudent.currentIndex !== targetIdx) {
    currentStudent.currentIndex = targetIdx;
    const origIdx = currentStudent.questionOrder[targetIdx] ?? targetIdx;
    currentStudent.selectedOption = currentStudent.answers[origIdx]?.value || '';
    renderStudentCurrentQuestion();
  }
}

function handleStudentRoomInputChange() {
  const rawRoom = String(document.getElementById('stuRoomInput')?.value || '').trim().toUpperCase();
  const badge = document.getElementById('studentRoomBadge');
  if (badge && rawRoom) badge.textContent = 'ROOM: ' + rawRoom;
  if (rawRoom) appSettings.roomCode = rawRoom;
  updateStudentDetectedQuizBanner();
  if (studentRoomInputDebounceTimer) clearTimeout(studentRoomInputDebounceTimer);
  if (rawRoom.length >= 3 && (isSupabaseConfigured() || appSettings.gasWebAppUrl)) {
    studentRoomInputDebounceTimer = setTimeout(() => {
      syncStudentRoomSessionFromCloud(rawRoom);
    }, 320);
  }
}

async function syncStudentRoomSessionFromCloud(roomCode) {
  const code = String(roomCode || appSettings.roomCode || 'THANAT01').toUpperCase().trim();
  if ((!isSupabaseConfigured() && !appSettings.gasWebAppUrl) || !code) {
    studentRoomSyncInFlight = false;
    updateStudentDetectedQuizBanner();
    return false;
  }
  studentRoomSyncInFlight = true;
  updateStudentDetectedQuizBanner();
  try {
    let knownQuizId = '';
    const existingSess = (appState.activeSession && String(appState.activeSession.roomCode || '').trim().toUpperCase() === code)
      ? appState.activeSession
      : (appState.activeSessionsByRoom?.[code] || null);
    if (existingSess && existingSess.quizId) {
      const cachedQuiz = (appState.quizzes || []).find(q => String(q.id) === String(existingSess.quizId));
      if (cachedQuiz && Array.isArray(cachedQuiz.questions) && cachedQuiz.questions.length > 0) {
        knownQuizId = String(cachedQuiz.id);
      }
    }

    let data = null;
    // 1) ดึงสถานะห้องสอบและชุดข้อสอบจาก Supabase ความเร็วสูงก่อน (< 100ms รองรับมือถือสแกน QR ทันที!)
    if (isSupabaseConfigured()) {
      data = await fetchSessionByRoomFromSupabase(code, knownQuizId);
    }

    // 2) Fallback ไปดึงจาก Google Apps Script หากใน Supabase ยังไม่มีข้อมูล (เช่น ห้องเก่าก่อนย้ายระบบ)
    if ((!data || data.status === 'error' || data.status === 'empty') && appSettings.gasWebAppUrl) {
      const reqPayload = {
        action: 'getSessionByRoom',
        room_code: code
      };
      if (knownQuizId) reqPayload.known_quiz_id = knownQuizId;
      const gasData = await callGoogleScript(reqPayload);
      if (gasData && gasData.status === 'ok' && gasData.session) {
        data = gasData;
      } else if (!data && gasData) {
        data = gasData;
      }
    }

    if (data && data.status === 'ok' && data.session) {
      let resolvedQuiz = data.quiz || null;
      if (!resolvedQuiz && data.quizAlreadyKnown && knownQuizId) {
        resolvedQuiz = (appState.quizzes || []).find(q => String(q.id) === knownQuizId) || null;
      }
      if (!resolvedQuiz) {
        resolvedQuiz = (appState.quizzes || []).find(q => String(q.id) === String(data.session.quizId)) || null;
      }
      if (!resolvedQuiz && isSupabaseConfigured() && data.session.quizId) {
        resolvedQuiz = await fetchQuizByIdFromSupabase(data.session.quizId);
      }
      if (!resolvedQuiz && appSettings.gasWebAppUrl) {
        const liveData = await callGoogleScript({ action: 'getLiveSessionData', session_id: data.session.id, room_code: code });
        if (liveData && liveData.status === 'ok' && liveData.quiz) {
          resolvedQuiz = liveData.quiz;
        }
      }
      if (resolvedQuiz) {
        const existingIdx = appState.quizzes.findIndex(q => q.id === resolvedQuiz.id);
        if (existingIdx !== -1) {
          const localQ = appState.quizzes[existingIdx];
          const localQs = localQ.questions || [];
          const remoteQs = resolvedQuiz.questions || [];
          // ป้องกันการเขียนทับหากชุดข้อสอบในเครื่อง/ลิงก์เชิญมีจำนวนข้อมากกว่าชุดเก่าบนคลาวด์
          if (localQs.length > remoteQs.length) {
            resolvedQuiz.questions = localQs;
          } else {
            remoteQs.forEach((rq, qi) => {
              if (!rq.imageUrl && localQs[qi]?.imageUrl) {
                rq.imageUrl = localQs[qi].imageUrl;
              }
              const hasRemoteOptImgs = Array.isArray(rq.optionImages) && rq.optionImages.some(Boolean);
              const hasLocalOptImgs = Array.isArray(localQs[qi]?.optionImages) && localQs[qi].optionImages.some(Boolean);
              if (!hasRemoteOptImgs && hasLocalOptImgs) {
                rq.optionImages = localQs[qi].optionImages;
              }
            });
          }
          appState.quizzes[existingIdx] = resolvedQuiz;
        } else {
          appState.quizzes.unshift(resolvedQuiz);
        }
      }
      appState.activeSession = data.session;
      if (!appState.activeSessionsByRoom || typeof appState.activeSessionsByRoom !== 'object') {
        appState.activeSessionsByRoom = {};
      }
      appState.activeSessionsByRoom[code] = data.session;
      if (Array.isArray(appState.clearedSessionIds)) {
        appState.clearedSessionIds = appState.clearedSessionIds.filter(id => id !== data.session.id);
      }
      saveAppState(false);
      return true;
    }
    if (data && data.status === 'empty' && urlImportedExamForRoom !== code) {
      if (appState.activeSession && String(appState.activeSession.roomCode || '').trim().toUpperCase() === code) {
        appState.activeSession = null;
        saveAppState(false);
      }
    }
    return false;
  } finally {
    studentRoomSyncInFlight = false;
    updateStudentDetectedQuizBanner();
  }
}

// ================= EMPLOYEE DIRECTORY AUTO-LOOKUP (GOOGLE SHEET) =================
function parseEmployeeMatrixClient(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const headers = rows[0].map(h => String(h || '').trim());
  const lowerHeaders = headers.map(h => h.toLowerCase());

  let idCol = -1, prefixCol = -1, fullNameCol = -1, firstNameCol = -1, lastNameCol = -1, deptCol = -1;
  lowerHeaders.forEach((h, i) => {
    if (idCol === -1 && /(รหัสพนักงาน|รหัสประจำตัว|emp[\s._-]?id|employee[\s._-]?id|emp[\s._-]?code|badge|รหัส$|code$|^id$)/i.test(h)) idCol = i;
    if (prefixCol === -1 && /(คำนำหน้า|title|prefix)/i.test(h)) prefixCol = i;
    if (fullNameCol === -1 && /(ชื่อ[\s-]*นามสกุล|ชื่อ[\s-]*สกุล|full[\s_-]?name|emp[\s_-]?name|employee[\s_-]?name|thai[\s_-]?name|^name$)/i.test(h)) fullNameCol = i;
    if (firstNameCol === -1 && /(^ชื่อ$|ชื่อจริง|first[\s_-]?name)/i.test(h)) firstNameCol = i;
    if (lastNameCol === -1 && /(นามสกุล|สกุล|last[\s_-]?name|surname)/i.test(h)) lastNameCol = i;
    if (deptCol === -1 && /(แผนก|ฝ่าย|หน่วยงาน|section|dept|department|line)/i.test(h)) deptCol = i;
  });

  if (idCol === -1) {
    idCol = /^(ลำดับ|no\.?|#)$/i.test(lowerHeaders[0] || '') ? 1 : 0;
  }
  if (fullNameCol === -1 && firstNameCol === -1) {
    fullNameCol = idCol + 1;
  }

  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const rawId = String(row[idCol] ?? '').trim();
    if (!rawId) continue;

    let fullName = '';
    if (fullNameCol !== -1 && row[fullNameCol]) {
      const pfx = (prefixCol !== -1 && prefixCol !== fullNameCol && row[prefixCol]) ? String(row[prefixCol]).trim() : '';
      const nm = String(row[fullNameCol]).trim();
      fullName = (pfx && !nm.startsWith(pfx)) ? (pfx + ' ' + nm) : nm;
      if (lastNameCol !== -1 && lastNameCol !== fullNameCol && row[lastNameCol]) {
        const ln = String(row[lastNameCol]).trim();
        if (ln && !fullName.includes(ln)) fullName += ' ' + ln;
      }
    } else {
      const parts = [];
      if (prefixCol !== -1 && row[prefixCol]) parts.push(String(row[prefixCol]).trim());
      if (firstNameCol !== -1 && row[firstNameCol]) parts.push(String(row[firstNameCol]).trim());
      if (lastNameCol !== -1 && row[lastNameCol]) parts.push(String(row[lastNameCol]).trim());
      fullName = parts.join(' ').trim();
    }
    if (!fullName) continue;
    const dept = (deptCol !== -1 && row[deptCol]) ? String(row[deptCol]).trim() : '';
    out.push({
      employeeId: rawId,
      fullName: fullName.replace(/\s+/g, ' ').trim(),
      department: dept
    });
  }
  return out;
}

async function loadEmployeeDirectory(forceReload = false) {
  if (!forceReload && Array.isArray(employeeDirectoryCache) && employeeDirectoryCache.length > 0) {
    return employeeDirectoryCache;
  }
  if (!forceReload && employeeDirectoryLoadingPromise) {
    return await employeeDirectoryLoadingPromise;
  }

  employeeDirectoryLoadingPromise = (async () => {
    // 1. พยายามดึงผ่าน Google Apps Script (อ่านได้แม้ไฟล์ Google Sheet เป็นส่วนตัวของเจ้าของบัญชี)
    if (appSettings.gasWebAppUrl) {
      try {
        const res = await callGoogleScript({ action: 'getEmployeeDirectory' });
        if (res && res.status === 'ok' && Array.isArray(res.employees) && res.employees.length > 0) {
          employeeDirectoryCache = res.employees;
          return employeeDirectoryCache;
        }
      } catch (e) {}
    }

    // 2. Fallback ดึงตรงจาก Google Sheets public CSV endpoint (หากแชร์ไฟล์เป็น Anyone with link)
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${EMPLOYEE_DIRECTORY_SPREADSHEET_ID}/gviz/tq?tqx=out:csv&gid=0`;
      const resp = await fetch(csvUrl);
      if (resp.ok) {
        const csvText = await resp.text();
        if (csvText && !csvText.trim().startsWith('<!DOCTYPE') && window.XLSX) {
          const wb = XLSX.read(csvText, { type: 'string', raw: true });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
          const parsed = parseEmployeeMatrixClient(aoa);
          if (parsed.length > 0) {
            employeeDirectoryCache = parsed;
            return employeeDirectoryCache;
          }
        }
      }
    } catch (e) {}

    return employeeDirectoryCache || [];
  })();

  const result = await employeeDirectoryLoadingPromise;
  employeeDirectoryLoadingPromise = null;
  return result;
}

function findEmployeeInList(list, rawEmpId) {
  const target = String(rawEmpId || '').trim();
  if (!target || !Array.isArray(list)) return null;
  const targetUpper = target.toUpperCase();
  const targetNoZero = targetUpper.replace(/^0+/, '');
  for (let i = 0; i < list.length; i++) {
    const emp = list[i];
    const eidUpper = String(emp.employeeId || '').trim().toUpperCase();
    const eidNoZero = eidUpper.replace(/^0+/, '');
    if (eidUpper === targetUpper || (targetNoZero && eidNoZero === targetNoZero)) {
      return emp;
    }
  }
  return null;
}

function handleStudentEmpIdInput() {
  const rawId = (document.getElementById('stuEmpIdInput')?.value || '').trim();
  const box = document.getElementById('stuAutoNameBox');
  const hiddenName = document.getElementById('stuNameInput');
  const manualWrap = document.getElementById('stuManualNameWrap');

  currentResolvedEmployee = null;
  if (hiddenName) hiddenName.value = '';
  if (manualWrap) manualWrap.style.display = 'none';

  if (employeeLookupDebounceTimer) {
    clearTimeout(employeeLookupDebounceTimer);
    employeeLookupDebounceTimer = null;
  }

  if (!rawId) {
    if (box) box.style.display = 'none';
    return;
  }

  // หากมีแคชอยู่แล้วให้ค้นหาและแสดงชื่อทันทีแบบ Real-time
  if (Array.isArray(employeeDirectoryCache) && employeeDirectoryCache.length > 0) {
    const instant = findEmployeeInList(employeeDirectoryCache, rawId);
    if (instant) {
      applyResolvedEmployeeUI(instant);
      return;
    }
  }

  if (rawId.length >= 4) {
    if (box) {
      box.className = 'stu-auto-name-box loading';
      box.style.display = 'block';
      box.innerHTML = '⏳ กำลังค้นหารายชื่อพนักงานจากฐานข้อมูล...';
    }
    employeeLookupDebounceTimer = setTimeout(() => {
      lookupStudentEmployeeNow();
    }, 320);
  } else if (box) {
    box.style.display = 'none';
  }
}

function applyResolvedEmployeeUI(emp) {
  currentResolvedEmployee = emp;
  const hiddenName = document.getElementById('stuNameInput');
  const box = document.getElementById('stuAutoNameBox');
  const manualWrap = document.getElementById('stuManualNameWrap');
  if (manualWrap) manualWrap.style.display = 'none';
  const displayFull = `${emp.employeeId} ${emp.fullName}`.trim();
  if (hiddenName) hiddenName.value = displayFull;
  if (box) {
    box.className = 'stu-auto-name-box found';
    box.style.display = 'block';
    box.innerHTML = `
      <div style="font-size:0.78rem;font-weight:700;color:#15803d;margin-bottom:2px;">✅ พบรายชื่อพนักงานอัตโนมัติ</div>
      <div style="font-size:1.02rem;font-weight:800;color:#14532d;">${escapeHtml(displayFull)}</div>
      ${emp.department ? `<div style="font-size:0.78rem;color:#166534;margin-top:2px;">แผนก/สังกัด: ${escapeHtml(emp.department)}</div>` : ''}
    `;
  }
}

function enableManualStudentNameInput() {
  const manualWrap = document.getElementById('stuManualNameWrap');
  if (manualWrap) {
    manualWrap.style.display = 'block';
    document.getElementById('stuManualNameInput')?.focus();
  }
}

async function lookupStudentEmployeeNow() {
  const rawId = (document.getElementById('stuEmpIdInput')?.value || '').trim();
  const box = document.getElementById('stuAutoNameBox');
  if (!rawId) {
    if (box) box.style.display = 'none';
    return null;
  }

  if (box) {
    box.className = 'stu-auto-name-box loading';
    box.style.display = 'block';
    box.innerHTML = '⏳ กำลังค้นหารายชื่อพนักงานจากฐานข้อมูล Google Sheet...';
  }

  // 1. ค้นหาจาก Directory Cache (หรือโหลด Directory เข้ามา)
  const dir = await loadEmployeeDirectory();
  let found = findEmployeeInList(dir, rawId);

  // 2. หากยังไม่พบและเชื่อม Apps Script อยู่ ลองเรียก lookupEmployee ตรงอีกรอบ
  if (!found && appSettings.gasWebAppUrl) {
    try {
      const res = await callGoogleScript({ action: 'lookupEmployee', employee_id: rawId });
      if (res && res.status === 'ok' && res.found) {
        found = {
          employeeId: res.employeeId || rawId,
          fullName: res.fullName || '',
          department: res.department || ''
        };
      }
    } catch (e) {}
  }

  // ตรวจสอบว่าผู้ใช้ไม่ได้เปลี่ยนช่องรหัสระหว่างรอ
  const latestVal = (document.getElementById('stuEmpIdInput')?.value || '').trim();
  if (latestVal !== rawId) return null;

  if (found) {
    applyResolvedEmployeeUI(found);
    return found;
  }

  currentResolvedEmployee = null;
  const hiddenName = document.getElementById('stuNameInput');
  if (hiddenName) hiddenName.value = '';
  if (box) {
    box.className = 'stu-auto-name-box not-found';
    box.style.display = 'block';
    box.innerHTML = `
      <div style="font-weight:700;">⚠️ ไม่พบรหัสพนักงาน "${escapeHtml(rawId)}" ในฐานข้อมูล</div>
      <div style="font-size:0.78rem;margin-top:3px;">
        กรุณาตรวจสอบตัวเลขรหัสพนักงานอีกครั้ง
        <a href="javascript:void(0)" onclick="enableManualStudentNameInput()" style="color:#0369a1;font-weight:700;text-decoration:underline;margin-left:6px;">หรือคลิกเพื่อกรอกชื่อเอง (พนักงานใหม่)</a>
      </div>
    `;
  }
  return null;
}

// ================= STUDENT PROGRESS PERSISTENCE (RESUME ON DISCONNECT) =================
function normalizeStudentIdForSession(empId, name) {
  const rawEmp = String(empId || '').trim();
  if (rawEmp) {
    const clean = rawEmp.toUpperCase().replace(/\s+/g, '');
    const stripped = clean.replace(/^0+/, '') || '0';
    return 'EMP_' + stripped;
  }
  return 'STU_' + String(name || 'ANON').replace(/\s+/g, '_').toUpperCase();
}

function getStudentProgressKey(sessionId, studentId) {
  return `HANA_STU_PROG_${String(sessionId || '')}_${String(studentId || '')}`;
}

function saveStudentLocalProgress(sessionId, stuObj, isCompleted = false) {
  if (!sessionId || !stuObj || !stuObj.id) return;
  try {
    const payload = {
      sessionId: String(sessionId),
      responseId: stuObj.responseId || '',
      roomCode: stuObj.roomCode || '',
      studentId: stuObj.id,
      empId: stuObj.empId || '',
      name: stuObj.name || '',
      department: stuObj.department || '',
      teamName: stuObj.teamName || '',
      answers: stuObj.answers || {},
      questionOrder: stuObj.questionOrder || [],
      optionOrderMap: stuObj.optionOrderMap || {},
      remainingSeconds: Number(stuObj.remainingSeconds || 0),
      tabSwitches: Number(stuObj.tabSwitches || 0),
      monitoringLog: stuObj.monitoringLog || [],
      startedAt: stuObj.startedAt || '',
      completed: Boolean(isCompleted),
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(getStudentProgressKey(sessionId, stuObj.id), JSON.stringify(payload));
  } catch (e) {}
}

function loadStudentLocalProgress(sessionId, studentId) {
  if (!sessionId || !studentId) return null;
  try {
    const raw = localStorage.getItem(getStudentProgressKey(sessionId, studentId));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function clearStudentLocalProgress(sessionId, studentId) {
  if (!sessionId || !studentId) return;
  try {
    localStorage.removeItem(getStudentProgressKey(sessionId, studentId));
  } catch (e) {}
}

async function studentEnterRoom() {
  const room = document.getElementById('stuRoomInput').value.trim().toUpperCase();
  const empId = (document.getElementById('stuEmpIdInput')?.value || '').trim();

  if (!room) return showToast('กรุณากรอกรหัสห้องสอบ (Room Name)');

  const joinBtn = document.getElementById('stuJoinBtn');
  if (joinBtn) {
    joinBtn.disabled = true;
    joinBtn.textContent = '⏳ กำลังตรวจสอบรายชื่อและโหลดข้อสอบห้อง ' + room + '...';
  }

  // ดึงข้อมูลห้องสอบ รายชื่อพนักงาน และความคืบหน้าข้อสอบพร้อมกันในรอบเดียว (Parallel) เพื่อเข้าสอบรอบแรกและรอบแก้ตัวได้ทันทีแบบ Real-time
  const preKnownSess = (appState.activeSession && String(appState.activeSession.roomCode || '').trim().toUpperCase() === room)
    ? appState.activeSession
    : null;
  const preStudentId = empId ? normalizeStudentIdForSession(empId, '') : '';

  const [, preLookedUp, preProgRes] = await Promise.all([
    syncStudentRoomSessionFromCloud(room),
    (empId && !currentResolvedEmployee) ? lookupStudentEmployeeNow() : Promise.resolve(currentResolvedEmployee),
    ((isSupabaseConfigured() || appSettings.gasWebAppUrl) && empId)
      ? fetchStudentProgressFromCloud(preKnownSess?.id || '', room, preStudentId, empId)
      : Promise.resolve(null)
  ]);

  let session = appState.activeSession;
  let sessionMatchesRoom = Boolean(session && String(session.roomCode || '').trim().toUpperCase() === room);

  // หากเพิ่งกด Launch บนเครื่องผู้สอนเมื่อสักครู่ ให้ลองเช็กซ้ำอีก 1 ครั้งหลัง 400ms ก่อนแจ้งว่ายังไม่เปิดสอบ
  if ((!session || !sessionMatchesRoom || session.status === 'finished' || session.status === 'cleared') && (isSupabaseConfigured() || appSettings.gasWebAppUrl)) {
    await new Promise(r => setTimeout(r, 400));
    await syncStudentRoomSessionFromCloud(room);
    session = appState.activeSession;
    sessionMatchesRoom = Boolean(session && String(session.roomCode || '').trim().toUpperCase() === room);
  }

  const cfg = session?.settings || {};

  // ค้นหาชื่อพนักงานอัตโนมัติจากรหัสพนักงานหากยังไม่ได้ดึงชื่อ
  let name = (document.getElementById('stuNameInput')?.value || '').trim();
  if (!name && preLookedUp) {
    name = `${preLookedUp.employeeId} ${preLookedUp.fullName}`.trim();
  }
  if (!name && empId) {
    const manualName = (document.getElementById('stuManualNameInput')?.value || '').trim();
    if (manualName) {
      name = `${empId} ${manualName}`.trim();
    }
  }

  const department = String(currentResolvedEmployee?.department || '').trim();

  if (!session || !sessionMatchesRoom || session.status === 'finished' || session.status === 'cleared') {
    if (joinBtn) {
      joinBtn.disabled = false;
      joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
    }
    return showToast('ขณะนี้ยังไม่มีข้อสอบที่เปิดสอบในห้องนี้ กรุณารอผู้คุมสอบกด Launch');
  }
  if (session.status === 'paused') {
    if (joinBtn) {
      joinBtn.disabled = false;
      joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
    }
    return showToast('ผู้คุมสอบหยุดรับคำตอบชั่วคราว กรุณารอสักครู่');
  }

  // ตรวจสอบ Require Names / Employee ID
  if (cfg.requireNames !== false) {
    if (!empId) {
      if (joinBtn) {
        joinBtn.disabled = false;
        joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
      }
      return showToast('กรุณากรอกรหัสประจำตัวพนักงานของคุณ');
    }
    if (!name) {
      if (joinBtn) {
        joinBtn.disabled = false;
        joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
      }
      return showToast('ไม่พบรหัสพนักงานนี้ในฐานข้อมูล กรุณาตรวจสอบรหัสพนักงานหรือกดกรอกชื่อเอง');
    }
  }
  if (!name) {
    const anonNum = getResponsesForSession(session).length + 1;
    name = `Anonymous #${anonNum}`;
  }

  // ตรวจสอบ Restrictions Passcode
  if (cfg.restrictionsEnabled && cfg.accessPasscode) {
    const enteredPass = (document.getElementById('stuPasscodeInput')?.value || '').trim();
    if (enteredPass !== cfg.accessPasscode) {
      if (joinBtn) {
        joinBtn.disabled = false;
        joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
      }
      return showToast('🔒 รหัสผ่านเข้าสอบไม่ถูกต้อง กรุณาตรวจสอบกับผู้คุมสอบ');
    }
  }

  const studentId = normalizeStudentIdForSession(empId, name);
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) {
    if (joinBtn) {
      joinBtn.disabled = false;
      joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
    }
    return showToast('ไม่พบชุดข้อสอบของห้องนี้');
  }

  // ดึงประวัติคำตอบเดิม (รองรับกรณีเน็ตหลุด/ปิดหน้าจอแล้วกลับเข้ามาทำต่อด้วยรหัสพนักงานเดิม)
  const localProg = loadStudentLocalProgress(session.id, studentId);
  let cloudResp = null;
  let cloudTotalAttempts = 0;
  let cloudFirstAttemptPct = undefined;
  let cloudAlreadyPassed = false;
  if (isSupabaseConfigured() || appSettings.gasWebAppUrl) {
    let progRes = (preProgRes && preKnownSess && String(preKnownSess.id) === String(session.id)) ? preProgRes : null;
    if (!progRes) {
      if (joinBtn) joinBtn.textContent = '⏳ กำลังตรวจสอบความคืบหน้าข้อสอบเดิม...';
      progRes = await fetchStudentProgressFromCloud(session.id, room, studentId, empId);
    }
    if (progRes && progRes.status === 'ok') {
      if (progRes.response) cloudResp = progRes.response;
      cloudTotalAttempts = Number(progRes.totalAttempts || 0);
      if (progRes.firstAttemptPercent !== undefined && progRes.firstAttemptPercent !== '') {
        cloudFirstAttemptPct = Number(progRes.firstAttemptPercent);
      }
      cloudAlreadyPassed = Boolean(progRes.alreadyPassed);
    }
  }

  if (joinBtn) {
    joinBtn.disabled = false;
    joinBtn.textContent = 'เข้าสู่ห้องสอบ (Join Exam Room)';
  }

  ensureRoomExistsInList(room);
  appSettings.roomCode = room;

  const empNorm = empId ? empId.replace(/^0+/, '').toLowerCase() : '';
  const matchesSameStudentInSession = (r) => {
    if (!r || String(r.sessionId) !== String(session.id)) return false;
    if (r.studentId === studentId) return true;
    if (empNorm && String(r.studentName || '').toLowerCase().includes(empNorm)) return true;
    return false;
  };

  if (cloudResp && cloudResp.id && !appState.responses.some(r => r && String(r.id) === String(cloudResp.id))) {
    const importedCloud = Object.assign({}, cloudResp, {
      sessionId: session.id,
      roomCode: room,
      studentId: studentId,
      studentName: name,
      department: department || cloudResp.department || ''
    });
    appState.responses.push(importedCloud);
  }

  let existingList = sortStudentResponsesAsc(appState.responses.filter(matchesSameStudentInSession));
  let latestExisting = existingList.length > 0 ? existingList[existingList.length - 1] : null;
  if (localProg?.responseId) {
    const byLocalRespId = existingList.find(r => String(r.id) === String(localProg.responseId));
    if (byLocalRespId && !byLocalRespId.completed) {
      latestExisting = byLocalRespId;
    }
  }

  const totalQ = (quiz.questions || []).length;
  const isPreviouslyCompleted = Boolean(
    latestExisting?.completed ||
    cloudResp?.completed ||
    localProg?.completed ||
    (cloudResp?.answers && totalQ > 0 && Object.keys(cloudResp.answers).length >= totalQ && cfg.deliveryMethod !== 'open_navigation')
  );

  // ตรวจสอบ One Attempt
  if (cfg.oneAttempt && isPreviouslyCompleted) {
    return showToast('🚫 ข้อสอบนี้กำหนดให้ทำได้เพียง 1 ครั้ง (One Attempt) คุณส่งข้อสอบไปแล้ว');
  }

  // รวมคำตอบเดิมจาก Local Storage + appState + Google Sheets (เฉพาะกรณีที่ยังทำไม่จบ)
  let mergedAnswers = {};
  let isResumingInProgress = false;
  if (!isPreviouslyCompleted) {
    const sameSittingCloud = (!localProg?.responseId || !cloudResp?.id || String(localProg.responseId) === String(cloudResp.id))
      ? cloudResp?.answers
      : null;
    const sources = [sameSittingCloud, latestExisting?.answers, localProg?.answers];
    sources.forEach(src => {
      if (src && typeof src === 'object') {
        Object.keys(src).forEach(k => {
          if (src[k] && src[k].value !== undefined && String(src[k].value).trim() !== '') {
            mergedAnswers[k] = src[k];
          }
        });
      }
    });
    isResumingInProgress = Object.keys(mergedAnswers).length > 0;
  } else {
    // สอบซ้ำรอบใหม่ -> ล้างแคชของรอบที่ทำจบแล้ว
    clearStudentLocalProgress(session.id, studentId);
  }

  const teamName = (cfg.deliveryMethod === 'team_challenge' || session.activityType === 'team')
    ? (document.getElementById('stuTeamSelect')?.value || localProg?.teamName || latestExisting?.teamName || 'Blue Team')
    : '';

  const baseIndices = Array.from({ length: totalQ }, (_, i) => i);
  const canReuseOrder = isResumingInProgress && Array.isArray(localProg?.questionOrder) && localProg.questionOrder.length === totalQ;
  const questionOrder = canReuseOrder
    ? localProg.questionOrder.slice()
    : ((cfg.shuffle && cfg.deliveryMethod !== 'teacher_paced') ? shuffleArrayCopy(baseIndices) : baseIndices);

  let optionOrderMap = {};
  if (isResumingInProgress && localProg?.optionOrderMap && typeof localProg.optionOrderMap === 'object') {
    optionOrderMap = JSON.parse(JSON.stringify(localProg.optionOrderMap));
  } else if (cfg.shuffleAnswers) {
    (quiz.questions || []).forEach((q, qIdx) => {
      if (q.type === 'MC' && Array.isArray(q.options)) {
        optionOrderMap[qIdx] = shuffleArrayCopy(q.options.map((_, oi) => oi));
      }
    });
  }

  // หาข้อแรกที่ยังไม่ได้ตอบเพื่อข้ามไปทำต่อทันทีเมื่อกลับเข้ามาหลังเน็ตหลุด
  let startDisplayIdx = 0;
  if (cfg.deliveryMethod === 'teacher_paced') {
    startDisplayIdx = Number(cfg.teacherPacedIndex || 0);
  } else if (isResumingInProgress) {
    const firstUnanswered = questionOrder.findIndex(origIdx => !mergedAnswers[origIdx] || !String(mergedAnswers[origIdx].value || '').trim());
    startDisplayIdx = firstUnanswered !== -1 ? firstUnanswered : Math.max(0, totalQ - 1);
  }

  const resolvedDept = department || localProg?.department || latestExisting?.department || '';
  const examStartedAt = (!isPreviouslyCompleted && (localProg?.startedAt || latestExisting?.startedAt))
    ? (localProg?.startedAt || latestExisting?.startedAt)
    : new Date().toISOString();
  stopStudentExamGuards();

  if (!appState.studentAttemptHistory || typeof appState.studentAttemptHistory !== 'object') {
    appState.studentAttemptHistory = {};
  }
  const histKey = `${quiz.id}__${studentId}`;
  let prevHist = appState.studentAttemptHistory[histKey];
  const quizPassCriteria = quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80;

  if (!prevHist && (existingList.some(r => r.completed || Object.keys(r.answers || {}).length > 0) || cloudTotalAttempts > 0)) {
    const answeredPrior = existingList.filter(r => r.completed || Object.keys(r.answers || {}).length > 0);
    const priorScores = answeredPrior.map(r => Number(r.percent || 0));
    const initPct = cloudFirstAttemptPct !== undefined
      ? cloudFirstAttemptPct
      : (priorScores.length > 0 ? priorScores[0] : Number(latestExisting?.percent || 0));
    if (isPreviouslyCompleted) {
      const completedCnt = Math.max(cloudTotalAttempts, priorScores.length, 1);
      const passedHit = priorScores.find(s => s >= quizPassCriteria);
      appState.studentAttemptHistory[histKey] = {
        completedCount: completedCnt,
        firstAttemptPercent: initPct,
        passedPercent: passedHit !== undefined ? passedHit : (cloudAlreadyPassed ? initPct : ''),
        attemptScores: priorScores.length > 0 ? priorScores : [initPct]
      };
      prevHist = appState.studentAttemptHistory[histKey];
    }
  }

  let activeResp = null;
  if (!latestExisting) {
    const isRetake = Boolean(prevHist && prevHist.completedCount > 0);
    const attemptCount = isRetake ? Math.max(prevHist.completedCount + 1, cloudTotalAttempts + 1) : Math.max(1, cloudTotalAttempts || 1);
    const lockedFirstPct = isRetake ? prevHist.firstAttemptPercent : (cloudFirstAttemptPct !== undefined ? cloudFirstAttemptPct : 0);
    const prevPassedPct = prevHist?.passedPercent !== undefined ? prevHist.passedPercent : '';
    activeResp = {
      id: 'RESP_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      sessionId: session.id,
      roomCode: room,
      studentId: studentId,
      studentName: name,
      department: resolvedDept,
      teamName: teamName,
      answers: JSON.parse(JSON.stringify(mergedAnswers)),
      score: 0,
      percent: 0,
      firstAttemptPercent: lockedFirstPct,
      passedPercent: prevPassedPct,
      passCriteria: quizPassCriteria,
      attemptCount: attemptCount,
      isNewAttempt: attemptCount > 1,
      tabSwitches: Math.max(Number(localProg?.tabSwitches || 0), 0),
      monitoringLog: localProg?.monitoringLog || [],
      startedAt: examStartedAt,
      completed: false,
      updatedAt: new Date().toISOString()
    };
    recalculateStudentScore(activeResp, quiz);
    appState.responses.push(activeResp);
    saveAppState();
  } else if (isPreviouslyCompleted && !cfg.oneAttempt) {
    // สอบแก้ตัวรอบใหม่: สร้างแถว Response ใหม่ต่อท้าย (ไม่เขียนทับรอบเก่า!) เพื่อให้หน้า Live Results แสดงชื่อเดิมแก้ตัวลงมาเรื่อยๆ จนกว่าจะสอบผ่าน
    const answeredPrior = existingList.filter(r => r.completed || Object.keys(r.answers || {}).length > 0);
    const h = appState.studentAttemptHistory[histKey] || {
      completedCount: Math.max(1, answeredPrior.length, cloudTotalAttempts),
      firstAttemptPercent: cloudFirstAttemptPct !== undefined ? cloudFirstAttemptPct : Number(answeredPrior[0]?.percent ?? latestExisting.percent ?? 0),
      passedPercent: '',
      attemptScores: answeredPrior.map(r => Number(r.percent || 0))
    };
    appState.studentAttemptHistory[histKey] = h;
    const nextAttemptNum = Math.max((h.completedCount || 1) + 1, answeredPrior.length + 1, cloudTotalAttempts + 1);
    activeResp = {
      id: 'RESP_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      sessionId: session.id,
      roomCode: room,
      studentId: studentId,
      studentName: name,
      department: resolvedDept || latestExisting.department || '',
      teamName: teamName || latestExisting.teamName || '',
      answers: {},
      score: 0,
      percent: 0,
      firstAttemptPercent: h.firstAttemptPercent,
      passedPercent: h.passedPercent !== undefined ? h.passedPercent : '',
      attemptScores: Array.isArray(h.attemptScores) ? h.attemptScores.slice() : [],
      passCriteria: quizPassCriteria,
      attemptCount: nextAttemptNum,
      isNewAttempt: true,
      tabSwitches: 0,
      monitoringLog: [],
      startedAt: new Date().toISOString(),
      finishedAt: '',
      elapsedMs: 0,
      completed: false,
      updatedAt: new Date().toISOString()
    };
    appState.responses.push(activeResp);
    saveAppState();
  } else {
    // ทำต่อในรอบเดิมที่ยังไม่เสร็จ (Resume)
    activeResp = latestExisting;
    activeResp.studentId = studentId;
    activeResp.studentName = name;
    activeResp.department = resolvedDept || activeResp.department || '';
    activeResp.teamName = teamName || activeResp.teamName || '';
    if (isResumingInProgress) {
      activeResp.answers = JSON.parse(JSON.stringify(mergedAnswers));
      recalculateStudentScore(activeResp, quiz);
      activeResp.completed = false;
    }
    activeResp.passCriteria = quizPassCriteria;
    saveAppState();
  }

  currentStudent = {
    id: studentId,
    responseId: activeResp.id,
    empId: empId,
    name: name,
    department: resolvedDept,
    teamName: teamName,
    roomCode: room,
    startedAt: activeResp.startedAt || examStartedAt,
    currentIndex: (isPreviouslyCompleted && !cfg.oneAttempt) ? 0 : startDisplayIdx,
    questionOrder: questionOrder,
    optionOrderMap: optionOrderMap,
    selectedOption: '',
    answers: JSON.parse(JSON.stringify(activeResp.answers || {})),
    tabSwitches: Number(activeResp.tabSwitches || 0),
    monitoringLog: Array.isArray(activeResp.monitoringLog) ? activeResp.monitoringLog : [],
    timerInterval: null,
    remainingSeconds: isResumingInProgress ? Number(localProg?.remainingSeconds || 0) : 0,
    monitoringActive: true
  };

  document.getElementById('studentRoomBadge').textContent = 'ROOM: ' + room;

  saveStudentLocalProgress(session.id, currentStudent, false);
  syncStudentResponseToGoogleSheet(activeResp, quiz);

  // เปิดใช้งาน Time Limit / Activity Monitoring / Restrictions
  const timerBadge = document.getElementById('stuTimerBadge');
  if (cfg.timeLimitEnabled) {
    startStudentTimer(cfg.timeLimitMinutes || 15, isResumingInProgress ? currentStudent.remainingSeconds : 0);
  } else if (timerBadge) {
    timerBadge.style.display = 'none';
  }

  const monBadge = document.getElementById('stuMonitoringBadge');
  if (cfg.activityMonitoring) {
    if (monBadge) monBadge.style.display = 'inline-block';
    document.addEventListener('visibilitychange', handleStudentVisibilityChange);
  } else if (monBadge) {
    monBadge.style.display = 'none';
  }

  if (cfg.restrictionsEnabled && cfg.blockCopyPaste) {
    document.addEventListener('copy', handleStudentRestrictionBlock);
    document.addEventListener('contextmenu', handleStudentRestrictionBlock);
  }

  const firstOrigIdx = currentStudent.questionOrder[currentStudent.currentIndex] ?? 0;
  currentStudent.selectedOption = currentStudent.answers[firstOrigIdx]?.value || '';

  const retakeBanner = document.getElementById('stuRestartRetakeBanner');
  if (retakeBanner) {
    if (isResumingInProgress && !cfg.oneAttempt) {
      const answeredCount = Object.keys(currentStudent.answers).length;
      retakeBanner.style.display = 'flex';
      const txtEl = document.getElementById('stuRestartRetakeText');
      if (txtEl) {
        txtEl.textContent = `🔄 กำลังทำต่อจากข้อที่ค้างไว้ (ตอบแล้ว ${answeredCount}/${totalQ} ข้อ)`;
      }
    } else {
      retakeBanner.style.display = 'none';
    }
  }

  document.getElementById('studentLoginStep').style.display = 'none';
  document.getElementById('studentDoneStep').style.display = 'none';
  document.getElementById('studentQuizStep').style.display = 'block';

  renderStudentCurrentQuestion();

  if (isResumingInProgress) {
    const answeredCount = Object.keys(currentStudent.answers).length;
    showToast(`🔄 พบข้อมูลการทำข้อสอบเดิม (ตอบไปแล้ว ${answeredCount}/${totalQ} ข้อ) — ทำต่อจากข้อที่ ${currentStudent.currentIndex + 1} ได้เลย!`);
  }
}

function studentStartFreshRetakeNow() {
  const session = appState.activeSession;
  if (!session) return;
  const cfg = session.settings || {};
  if (cfg.oneAttempt) return showToast('ข้อสอบนี้กำหนดให้ทำได้เพียง 1 ครั้ง');
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) return;
  if (!confirm('ต้องการส่ง/จบข้อสอบรอบที่ค้างอยู่นี้ แล้วเริ่มทำข้อสอบแก้ตัวรอบใหม่ตั้งแต่ข้อที่ 1 ใช่หรือไม่?')) return;

  const passCriteria = quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80;
  const prevResp = findActiveStudentResponseRow(session, currentStudent);
  if (prevResp) {
    prevResp.completed = true;
    prevResp.finishedAt = new Date().toISOString();
    recalculateStudentScore(prevResp, quiz);
    syncStudentResponseToGoogleSheet(prevResp, quiz);
  }

  if (!appState.studentAttemptHistory || typeof appState.studentAttemptHistory !== 'object') {
    appState.studentAttemptHistory = {};
  }
  const histKey = `${quiz.id}__${currentStudent.id}`;
  const priorRows = (appState.responses || []).filter(r =>
    r && String(r.sessionId) === String(session.id) && r.studentId === currentStudent.id && (r.completed || Object.keys(r.answers || {}).length > 0)
  );
  const priorScores = priorRows.map(r => Number(r.percent || 0));
  const firstPct = priorScores.length > 0 ? priorScores[0] : 0;
  const passedHit = priorScores.find(s => s >= passCriteria);
  appState.studentAttemptHistory[histKey] = {
    completedCount: Math.max(1, priorRows.length),
    firstAttemptPercent: firstPct,
    passedPercent: passedHit !== undefined ? passedHit : '',
    attemptScores: priorScores.length > 0 ? priorScores : [firstPct]
  };

  const totalQ = (quiz.questions || []).length;
  const baseIndices = Array.from({ length: totalQ }, (_, i) => i);
  const newQOrder = (cfg.shuffle && cfg.deliveryMethod !== 'teacher_paced') ? shuffleArrayCopy(baseIndices) : baseIndices;
  const newOptOrder = {};
  if (cfg.shuffleAnswers) {
    (quiz.questions || []).forEach((q, qIdx) => {
      if (q.type === 'MC' && Array.isArray(q.options)) {
        newOptOrder[qIdx] = shuffleArrayCopy(q.options.map((_, oi) => oi));
      }
    });
  }

  const nextAttemptNum = Math.max(2, priorRows.length + 1);
  const newNow = new Date().toISOString();
  const newResp = {
    id: 'RESP_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    sessionId: session.id,
    roomCode: currentStudent.roomCode,
    studentId: currentStudent.id,
    studentName: currentStudent.name,
    department: currentStudent.department || '',
    teamName: currentStudent.teamName || '',
    answers: {},
    score: 0,
    percent: 0,
    firstAttemptPercent: firstPct,
    passedPercent: passedHit !== undefined ? passedHit : '',
    attemptScores: priorScores,
    passCriteria: passCriteria,
    attemptCount: nextAttemptNum,
    isNewAttempt: true,
    tabSwitches: 0,
    monitoringLog: [],
    startedAt: newNow,
    finishedAt: '',
    elapsedMs: 0,
    completed: false,
    updatedAt: newNow
  };
  appState.responses.push(newResp);

  currentStudent.responseId = newResp.id;
  currentStudent.startedAt = newNow;
  currentStudent.currentIndex = 0;
  currentStudent.questionOrder = newQOrder;
  currentStudent.optionOrderMap = newOptOrder;
  currentStudent.selectedOption = '';
  currentStudent.answers = {};
  if (cfg.timeLimitEnabled) {
    startStudentTimer(cfg.timeLimitMinutes || 15, 0);
  }

  const retakeBanner = document.getElementById('stuRestartRetakeBanner');
  if (retakeBanner) retakeBanner.style.display = 'none';

  saveAppState();
  saveStudentLocalProgress(session.id, currentStudent, false);
  syncStudentResponseToGoogleSheet(newResp, quiz);
  renderStudentCurrentQuestion();
  showToast(`🔁 เริ่มทำข้อสอบแก้ตัว ครั้งที่ ${nextAttemptNum} ตั้งแต่ข้อที่ 1 แล้ว!`);
}

function renderStudentCurrentQuestion() {
  const session = appState.activeSession;
  if (!session) return;
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  if (!quiz) return;
  const questions = quiz.questions || [];
  const cfg = session.settings || {};
  const method = cfg.deliveryMethod || 'instant_feedback';

  const displayIdx = Math.min(Math.max(0, currentStudent.currentIndex), Math.max(0, questions.length - 1));
  const origQIdx = currentStudent.questionOrder?.[displayIdx] ?? displayIdx;
  const q = questions[origQIdx];
  if (!q) return;

  document.getElementById('stuQuizTitleDisplay').textContent = quiz.title;
  document.getElementById('stuDisplayName').textContent =
    `ผู้เข้าสอบ: ${currentStudent.name}${currentStudent.department ? ` (แผนก: ${currentStudent.department})` : ''}${currentStudent.teamName ? ` [${currentStudent.teamName}]` : ''} | ห้อง: ${currentStudent.roomCode}`;
  document.getElementById('stuProgressBadge').textContent = `ข้อ ${displayIdx + 1} / ${questions.length}`;

  // จัดการปุ่มและแถบควบคุมตาม Delivery Method
  const prevBtn = document.getElementById('stuPrevBtn');
  const submitBtn = document.getElementById('stuSubmitBtn');
  const finishAllBtn = document.getElementById('stuFinishAllBtn');
  const openNavBar = document.getElementById('stuOpenNavBar');
  const tpBanner = document.getElementById('stuTeacherPacedBanner');

  if (tpBanner) tpBanner.style.display = method === 'teacher_paced' ? 'block' : 'none';

  if (method === 'open_navigation') {
    if (prevBtn) prevBtn.style.visibility = displayIdx > 0 ? 'visible' : 'hidden';
    if (submitBtn) submitBtn.textContent = displayIdx + 1 < questions.length ? 'บันทึกและไปข้อถัดไป ➡' : 'บันทึกคำตอบข้อนี้';
    if (finishAllBtn) finishAllBtn.style.display = 'inline-flex';
    if (openNavBar) {
      openNavBar.style.display = 'flex';
      openNavBar.innerHTML = currentStudent.questionOrder.map((oIdx, dIdx) => {
        const isCurrent = dIdx === displayIdx;
        const isAns = Boolean(currentStudent.answers[oIdx]?.value);
        return `<button type="button" class="stu-nav-pill ${isCurrent ? 'current' : (isAns ? 'answered' : '')}" onclick="studentJumpToQuestion(${dIdx})">${dIdx + 1}</button>`;
      }).join('');
    }
  } else {
    if (openNavBar) openNavBar.style.display = 'none';
    if (finishAllBtn) finishAllBtn.style.display = 'none';
    if (prevBtn) prevBtn.style.visibility = (method === 'teacher_paced' || displayIdx === 0) ? 'hidden' : 'visible';
    if (submitBtn) submitBtn.textContent = 'ส่งคำตอบ (Submit Answer)';
  }

  const prevAns = currentStudent.answers[origQIdx]?.value || '';
  if (!currentStudent.selectedOption) {
    currentStudent.selectedOption = prevAns;
  }

  const container = document.getElementById('stuQuestionContainer');

  let imageHtml = '';
  if (q.imageUrl) {
    const imgSrc = getDisplayImageUrl(q.imageUrl);
    imageHtml = `
      <div class="stu-question-image-wrap">
        <img src="${escapeHtml(imgSrc)}" data-orig-url="${escapeHtml(q.imageUrl)}" referrerpolicy="no-referrer" loading="eager" onerror="handleQuestionImageError(this)"
          class="stu-question-image" onclick="openImageLightbox('${escapeHtml(q.imageUrl)}')" title="แตะเพื่อขยายรูปภาพ" />
      </div>
    `;
  }

  let inputHtml = '';
  if (q.type === 'MC') {
    const rawOpts = q.options || [];
    const optImgs = Array.isArray(q.optionImages) ? q.optionImages : [];
    const hasAnyOptImages = optImgs.some(u => Boolean(u && String(u).trim()));
    const totalChoices = Math.max(rawOpts.length, hasAnyOptImages ? optImgs.length : 0);
    let order = currentStudent.optionOrderMap?.[origQIdx];
    if (!Array.isArray(order) || order.length !== totalChoices) {
      order = Array.from({ length: totalChoices }, (_, i) => i);
    }
    const buttonsHtml = order.map((origOptIdx, visualIdx) => {
      const opt = rawOpts[origOptIdx] || '';
      const origLetter = getChoiceLetter(origOptIdx);
      const displayLetter = getChoiceLetter(visualIdx);
      const cleanOpt = stripChoicePrefix(opt);
      const optImgRaw = String(optImgs[origOptIdx] || '').trim();
      const showOptText = cleanOpt && !(optImgRaw && isDefaultPlaceholderOptionText(cleanOpt));
      const dispOptImgUrl = optImgRaw ? getDisplayImageUrl(optImgRaw) : '';
      const isDataImg = dispOptImgUrl.startsWith('data:');
      const optImgHtml = optImgRaw
        ? `<div class="stu-option-img-box">
             <img src="${escapeHtml(dispOptImgUrl)}" ${isDataImg ? '' : `data-orig-url="${escapeHtml(optImgRaw)}" onerror="handleQuestionImageError(this)"`} referrerpolicy="no-referrer" loading="eager" class="stu-option-image" />
             <span class="stu-option-zoom-btn" onclick="openStudentOptionImageZoom(${origQIdx}, ${origOptIdx}, event)" title="ขยายรูปภาพ">🔍</span>
           </div>`
        : '';
      const selectedClass = currentStudent.selectedOption === origLetter ? 'selected' : '';
      return `
        <button type="button" class="student-option-btn ${selectedClass}" data-optval="${origLetter}" onclick="studentSelectOption('${origLetter}')">
          <span class="option-letter-badge">${displayLetter}</span>
          ${optImgHtml}
          ${showOptText ? `<span>${escapeHtml(cleanOpt)}</span>` : ''}
        </button>
      `;
    }).join('');
    inputHtml = hasAnyOptImages ? `<div class="stu-options-image-grid">${buttonsHtml}</div>` : buttonsHtml;
  } else if (q.type === 'TF') {
    inputHtml = ['True', 'False'].map(val => {
      const selectedClass = currentStudent.selectedOption === val ? 'selected' : '';
      return `
        <button type="button" class="student-option-btn ${selectedClass}" data-optval="${val}" onclick="studentSelectOption('${val}')">
          <span class="option-letter-badge">${val.charAt(0)}</span>
          <span>${val === 'True' ? 'True (ถูก / ใช่)' : 'False (ผิด / ไม่ใช่)'}</span>
        </button>
      `;
    }).join('');
  } else {
    inputHtml = `
      <div class="form-group" style="margin-top:12px;">
        <label>พิมพ์คำตอบของคุณ:</label>
        <input type="text" id="stuShortAnswerInput" class="form-input" placeholder="พิมพ์คำตอบที่นี่..."
          value="${escapeHtml(currentStudent.selectedOption || prevAns)}"
          oninput="currentStudent.selectedOption = this.value" />
      </div>
    `;
  }

  container.innerHTML = `
    <div style="font-size:1.08rem;font-weight:600;color:#1e293b;margin-bottom:12px;line-height:1.5;">
      ${displayIdx + 1}. ${escapeHtml(q.text)}
    </div>
    ${imageHtml}
    <div>${inputHtml}</div>
  `;
}

function openStudentOptionImageZoom(origQIdx, origOptIdx, event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  const session = appState.activeSession;
  const quiz = appState.quizzes.find(q => q.id === session?.quizId) || appState.quizzes[0];
  const rawUrl = quiz?.questions?.[origQIdx]?.optionImages?.[origOptIdx];
  if (rawUrl) {
    openImageLightbox(rawUrl);
  }
}

function studentSelectOption(val) {
  currentStudent.selectedOption = val;
  document.querySelectorAll('#stuQuestionContainer .student-option-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.getAttribute('data-optval') === val);
  });
}

function studentJumpToQuestion(displayIdx) {
  currentStudent.currentIndex = displayIdx;
  const origQIdx = currentStudent.questionOrder?.[displayIdx] ?? displayIdx;
  currentStudent.selectedOption = currentStudent.answers[origQIdx]?.value || '';
  renderStudentCurrentQuestion();
}

function studentNavQuestion(delta) {
  const session = appState.activeSession;
  const quiz = appState.quizzes.find(q => q.id === session?.quizId) || appState.quizzes[0];
  if (!quiz) return;
  const next = currentStudent.currentIndex + delta;
  if (next >= 0 && next < quiz.questions.length) {
    studentJumpToQuestion(next);
  }
}

function studentSubmitCurrentAnswer() {
  const session = appState.activeSession;
  if (!session || session.status === 'finished' || session.status === 'cleared') {
    return showToast('การสอบในห้องนี้สิ้นสุดแล้ว');
  }
  if (session.status === 'paused') {
    return showToast('ผู้คุมสอบหยุดรับคำตอบชั่วคราว กรุณารอสักครู่');
  }
  const quiz = appState.quizzes.find(q => q.id === session.quizId) || appState.quizzes[0];
  const cfg = session.settings || {};
  const method = cfg.deliveryMethod || 'instant_feedback';

  const displayIdx = currentStudent.currentIndex;
  const origQIdx = currentStudent.questionOrder?.[displayIdx] ?? displayIdx;
  const q = quiz.questions[origQIdx];

  let val = String(currentStudent.selectedOption || '').trim();
  if (!val) {
    const selectedBtn = document.querySelector('#stuQuestionContainer .student-option-btn.selected');
    if (selectedBtn) val = selectedBtn.getAttribute('data-optval') || '';
  }
  if (!val) {
    const shortInput = document.getElementById('stuShortAnswerInput');
    if (shortInput) val = shortInput.value.trim();
  }
  if (!val) return showToast('กรุณาเลือกหรือพิมพ์คำตอบก่อนกดส่ง');

  const isCorrect = checkAnswerCorrectness(q, val);
  currentStudent.answers[origQIdx] = { value: val, isCorrect: isCorrect };

  let resp = findActiveStudentResponseRow(session, currentStudent);
  if (!resp) {
    resp = {
      id: currentStudent.responseId || ('RESP_' + Date.now() + '_' + Math.floor(Math.random() * 1000)),
      sessionId: session.id,
      roomCode: currentStudent.roomCode,
      studentId: currentStudent.id,
      studentName: currentStudent.name,
      department: currentStudent.department || '',
      teamName: currentStudent.teamName || '',
      answers: {},
      score: 0,
      percent: 0,
      tabSwitches: currentStudent.tabSwitches || 0,
      monitoringLog: currentStudent.monitoringLog || [],
      startedAt: currentStudent.startedAt || new Date().toISOString()
    };
    currentStudent.responseId = resp.id;
    appState.responses.push(resp);
  }
  resp.answers = Object.assign({}, currentStudent.answers);
  resp.tabSwitches = currentStudent.tabSwitches || 0;
  resp.monitoringLog = currentStudent.monitoringLog || [];
  recalculateStudentScore(resp, quiz);
  resp.updatedAt = new Date().toISOString();

  const isAutoFinishingLastQuestion = (method !== 'open_navigation' && method !== 'teacher_paced' && (displayIdx + 1 >= quiz.questions.length));

  saveAppState();
  saveStudentLocalProgress(session.id, currentStudent, false);
  // หากเป็นข้อสุดท้ายที่จะเรียก finishStudentExam() ทันที ให้ส่งซิงก์ครั้งเดียวตอน completed=true เพื่อไม่ให้เกิด Race Condition เขียนทับกันบน Apps Script
  if (!isAutoFinishingLastQuestion) {
    syncStudentResponseToGoogleSheet(resp, quiz);
  }

  if (cfg.instantFeedback && method !== 'open_navigation') {
    let shownAnswer = q.correctAnswer;
    if (!isCorrect && q.type === 'MC') {
      const order = currentStudent.optionOrderMap?.[origQIdx];
      const origChar = String(q.correctAnswer || 'A').toUpperCase().charCodeAt(0) - 65;
      if (Array.isArray(order) && origChar >= 0) {
        const visPos = order.indexOf(origChar);
        if (visPos !== -1) shownAnswer = getChoiceLetter(visPos);
      }
    }
    showToast(isCorrect ? '✅ คำตอบถูกต้อง!' : `❌ คำตอบยังไม่ถูก (เฉลยบนหน้าจอนี้: ${shownAnswer})`);
  }

  if (method === 'teacher_paced') {
    showToast(`✅ ส่งคำตอบข้อที่ ${displayIdx + 1} แล้ว รอผู้คุมสอบเปลี่ยนข้อถัดไป`);
    return;
  }

  if (method === 'open_navigation') {
    if (displayIdx + 1 < quiz.questions.length) {
      studentJumpToQuestion(displayIdx + 1);
    } else {
      renderStudentCurrentQuestion();
      showToast('บันทึกคำตอบแล้ว สามารถตรวจทานหรือกด "ส่งข้อสอบทั้งหมด" ด้านล่างได้');
    }
    return;
  }

  if (displayIdx + 1 < quiz.questions.length) {
    studentJumpToQuestion(displayIdx + 1);
  } else {
    finishStudentExam();
  }
}

function studentFinishOpenNavQuiz() {
  const session = appState.activeSession;
  const quiz = appState.quizzes.find(q => q.id === session?.quizId);
  const answeredCount = Object.keys(currentStudent.answers || {}).length;
  const totalQ = (quiz?.questions || []).length;
  if (answeredCount < totalQ) {
    if (!confirm(`คุณตอบไปแล้ว ${answeredCount} / ${totalQ} ข้อ ต้องการส่งข้อสอบทั้งหมดเลยใช่หรือไม่?`)) return;
  }
  finishStudentExam();
}

function finishStudentExam() {
  stopStudentExamGuards();
  const session = appState.activeSession;
  const quiz = appState.quizzes.find(q => q.id === session?.quizId) || appState.quizzes[0];
  const cfg = session?.settings || {};
  const passCriteria = quiz?.passPercent !== undefined ? Number(quiz.passPercent) : 80;

  let resp = findActiveStudentResponseRow(session, currentStudent);
  if (resp) {
    resp.answers = Object.assign({}, resp.answers || {}, currentStudent.answers || {});
    const finishIso = new Date().toISOString();
    const startMs = Date.parse(resp.startedAt || currentStudent.startedAt || '');
    const finishMs = Date.parse(finishIso);
    const elapsedMs = (!isNaN(startMs) && !isNaN(finishMs) && finishMs >= startMs)
      ? Math.max(1000, finishMs - startMs)
      : 0;
    resp.completed = true;
    resp.startedAt = resp.startedAt || currentStudent.startedAt || finishIso;
    resp.finishedAt = finishIso;
    resp.elapsedMs = elapsedMs;
    recalculateStudentScore(resp, quiz);
    resp.passCriteria = passCriteria;

    const retakeBanner = document.getElementById('stuRestartRetakeBanner');
    if (retakeBanner) retakeBanner.style.display = 'none';

    if (!appState.studentAttemptHistory || typeof appState.studentAttemptHistory !== 'object') {
      appState.studentAttemptHistory = {};
    }
    const histKey = `${quiz?.id || 'Q'}__${currentStudent.id}`;
    const prevHist = appState.studentAttemptHistory[histKey];
    if (!prevHist) {
      resp.attemptCount = Math.max(1, Number(resp.attemptCount || 1));
      resp.firstAttemptPercent = resp.firstAttemptPercent !== undefined && resp.attemptCount > 1
        ? resp.firstAttemptPercent
        : resp.percent;
      resp.passedPercent = resp.percent >= passCriteria ? resp.percent : '';
      resp.attemptScores = resp.attemptCount > 1 && resp.firstAttemptPercent !== resp.percent
        ? [resp.firstAttemptPercent, resp.percent]
        : [resp.percent];
      appState.studentAttemptHistory[histKey] = {
        completedCount: resp.attemptScores.length,
        firstAttemptPercent: resp.firstAttemptPercent,
        passedPercent: resp.passedPercent,
        attemptScores: resp.attemptScores.slice()
      };
    } else {
      const prevScores = Array.isArray(prevHist.attemptScores) && prevHist.attemptScores.length > 0
        ? prevHist.attemptScores.slice()
        : [Number(prevHist.firstAttemptPercent ?? 0)];
      const alreadyPassedBefore = prevScores.some(s => Number(s) >= passCriteria);
      if (!alreadyPassedBefore) {
        prevScores.push(resp.percent);
      }
      resp.attemptCount = Math.max(Number(resp.attemptCount || 1), prevScores.length);
      resp.firstAttemptPercent = prevHist.firstAttemptPercent;
      resp.passedPercent = alreadyPassedBefore
        ? (prevHist.passedPercent !== '' && prevHist.passedPercent !== undefined ? prevHist.passedPercent : prevScores.find(s => Number(s) >= passCriteria))
        : (resp.percent >= passCriteria ? resp.percent : '');
      resp.attemptScores = prevScores;
      appState.studentAttemptHistory[histKey] = {
        completedCount: prevScores.length,
        firstAttemptPercent: prevHist.firstAttemptPercent,
        passedPercent: resp.passedPercent,
        attemptScores: prevScores
      };
    }
    resp.passStatus = (resp.percent >= passCriteria || resp.passedPercent !== '') ? 'ผ่าน (PASS)' : 'ไม่ผ่าน (FAIL)';
    resp.updatedAt = new Date().toISOString();
    saveAppState();
    if (session) saveStudentLocalProgress(session.id, currentStudent, true);
    if (quiz) syncStudentResponseToGoogleSheet(resp, quiz);
  }

  document.getElementById('studentQuizStep').style.display = 'none';
  document.getElementById('studentDoneStep').style.display = 'block';

  const scoreEl = document.getElementById('stuFinalScoreText');
  const passBadgeEl = document.getElementById('stuPassStatusBadge');
  const emojiEl = document.getElementById('stuDoneEmoji');
  if (cfg.showFinalScore !== false && resp && quiz) {
    const isPassed = Number(resp.percent || 0) >= passCriteria;
    scoreEl.textContent = `คะแนนของคุณ: ${resp.score} / ${(quiz.questions || []).length} ข้อ (${resp.percent}%)`;
    scoreEl.style.color = isPassed ? '#16a34a' : '#dc2626';
    if (emojiEl) emojiEl.textContent = isPassed ? '🎉' : '📝';
    if (passBadgeEl) {
      passBadgeEl.innerHTML = isPassed
        ? `<span class="soc-code-pill" style="background:#dcfce7;color:#166534;padding:6px 14px;border-radius:999px;font-size:0.9rem;">✅ ผ่านเกณฑ์ (เกณฑ์ผ่าน ${passCriteria}%)</span>`
        : `<span class="soc-code-pill" style="background:#fee2e2;color:#991b1b;padding:6px 14px;border-radius:999px;font-size:0.9rem;">❌ ยังไม่ผ่านเกณฑ์ (เกณฑ์ผ่าน ${passCriteria}%)</span>`;
    }
  } else {
    scoreEl.textContent = 'บันทึกคำตอบเรียบร้อยแล้ว (ผู้คุมสอบปิดการแสดงคะแนนรวม)';
    scoreEl.style.color = '#0369a1';
    if (passBadgeEl) passBadgeEl.innerHTML = '';
  }
}

function studentResetToLogin() {
  stopStudentExamGuards();
  currentResolvedEmployee = null;
  const empEl = document.getElementById('stuEmpIdInput');
  if (empEl) empEl.value = '';
  const nameEl = document.getElementById('stuNameInput');
  if (nameEl) nameEl.value = '';
  const manualEl = document.getElementById('stuManualNameInput');
  if (manualEl) manualEl.value = '';
  const manualWrap = document.getElementById('stuManualNameWrap');
  if (manualWrap) manualWrap.style.display = 'none';
  const box = document.getElementById('stuAutoNameBox');
  if (box) box.style.display = 'none';
  document.getElementById('studentDoneStep').style.display = 'none';
  document.getElementById('studentQuizStep').style.display = 'none';
  document.getElementById('studentLoginStep').style.display = 'block';
  updateStudentDetectedQuizBanner();
}

function checkAnswerCorrectness(question, givenValue) {
  const expected = String(question.correctAnswer || '').trim().toLowerCase();
  const actual = String(givenValue || '').trim().toLowerCase();
  if (!expected) return true;
  if (question.type === 'MC') {
    return expected.charAt(0) === actual.charAt(0);
  }
  return expected === actual;
}

function recalculateStudentScore(resp, quiz) {
  const totalQ = (quiz?.questions || []).length || 1;
  let score = 0;
  Object.values(resp.answers || {}).forEach(a => {
    if (a && a.isCorrect) score++;
  });
  resp.score = score;
  resp.percent = Math.round((score / totalQ) * 100);
}

function mergeRemoteSessionResponsesIntoState(remoteList, targetSessionId, clearedSet) {
  if (!Array.isArray(remoteList) || !targetSessionId) return;
  const sessStr = String(targetSessionId);
  remoteList.forEach(remoteResp => {
    if (!remoteResp || clearedSet.has(remoteResp.sessionId)) return;
    if (String(remoteResp.sessionId) !== sessStr) return;

    const remoteIdStr = String(remoteResp.id || '').trim();
    let existingIdx = -1;
    if (remoteIdStr) {
      existingIdx = appState.responses.findIndex(localR =>
        localR && String(localR.id || '').trim() === remoteIdStr
      );
    }
    // Fallback เฉพาะแถวเก่าที่ไม่มี response_id
    if (existingIdx === -1 && !remoteIdStr) {
      existingIdx = appState.responses.findIndex(localR =>
        localR && String(localR.sessionId) === sessStr && String(localR.studentId) === String(remoteResp.studentId || '')
      );
    }

    if (existingIdx !== -1) {
      const localR = appState.responses[existingIdx];
      const localCnt = Object.keys(localR.answers || {}).length;
      const remoteCnt = Object.keys(remoteResp.answers || {}).length;
      if (remoteCnt > localCnt || (remoteCnt === localCnt && (remoteResp.completed || !localR.completed))) {
        appState.responses[existingIdx] = remoteResp;
      }
    } else {
      appState.responses.push(remoteResp);
    }
  });
}
const GAS_READ_GET_ACTIONS = new Set([
  'ping',
  'getSessionByRoom',
  'getStudentProgress',
  'lookupEmployee',
  'getEmployeeDirectory',
  'getLiveSessionData',
  'getLiveResponsesFast'
]);

async function callGoogleScript(payload) {
  if (!appSettings.gasWebAppUrl || !payload) return null;
  const baseUrl = appSettings.gasWebAppUrl;
  const action = String(payload.action || '');

  // สำหรับคำสั่งอ่านข้อมูลขนาดเล็ก (เช่น มือถือสแกน QR เข้าห้องสอบบน iOS ตัวสแกนโค้ด / LINE / Safari) ใช้ GET + cache-buster ก่อนเพื่อหลบปัญหา POST Redirect ข้ามโดเมนบน WebView มือถือ แล้วมี POST เป็น Fallback
  if (GAS_READ_GET_ACTIONS.has(action)) {
    try {
      const qs = new URLSearchParams();
      Object.entries(payload).forEach(([k, v]) => {
        if (v !== undefined && v !== null && typeof v !== 'object') {
          qs.set(k, String(v));
        }
      });
      qs.set('_ts', String(Date.now()));
      const sep = baseUrl.includes('?') ? '&' : '?';
      const getRes = await fetch(`${baseUrl}${sep}${qs.toString()}`, {
        method: 'GET',
        cache: 'no-store'
      });
      const parsed = await getRes.json();
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (getErr) {
      // Fallback ไปใช้ POST ด้านล่าง
    }
  }

  try {
    const res = await fetch(baseUrl, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    if (action === 'getAllData' || action === 'getTrainerAccounts') {
      try {
        const sep = baseUrl.includes('?') ? '&' : '?';
        const fbRes = await fetch(`${baseUrl}${sep}action=${encodeURIComponent(action)}&_ts=${Date.now()}`, {
          method: 'GET',
          cache: 'no-store'
        });
        return await fbRes.json();
      } catch (e2) {}
    }
    console.warn('Google Script Sync warning:', err);
    return null;
  }
}

// ================= SUPABASE REALTIME + STORAGE + APPS SCRIPT REPORT BRIDGE =================

function sanitizeStorageSegment(str) {
  const cleaned = String(str || 'exam')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .substring(0, 48);
  return cleaned || 'exam';
}

function dataUrlToBlob(dataUrl, fallbackMime = 'image/jpeg') {
  const parts = String(dataUrl || '').split(',');
  if (parts.length < 2) return null;
  const mimeMatch = parts[0].match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const bstr = atob(parts[1]);
  const u8 = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) {
    u8[i] = bstr.charCodeAt(i);
  }
  return new Blob([u8], { type: mime });
}

async function uploadDataUrlToSupabaseStorage(dataUrl, quizTitle, itemLabel, mimeType = 'image/jpeg') {
  const sb = getSupabaseClient();
  if (!sb || !dataUrl || !String(dataUrl).startsWith('data:image/')) return '';
  try {
    const blob = dataUrlToBlob(dataUrl, mimeType);
    if (!blob) return '';
    const ext = mimeType.includes('png') ? 'png' : (mimeType.includes('webp') ? 'webp' : 'jpg');
    const folder = sanitizeStorageSegment(quizTitle);
    const label = sanitizeStorageSegment(itemLabel);
    const objectPath = `${folder}/${label}_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
    const { error } = await sb.storage.from(SUPABASE_IMAGE_BUCKET).upload(objectPath, blob, {
      contentType: mimeType,
      upsert: true,
      cacheControl: '31536000'
    });
    if (error) {
      console.warn('Supabase Storage upload warning:', error.message);
      return '';
    }
    const { data } = sb.storage.from(SUPABASE_IMAGE_BUCKET).getPublicUrl(objectPath);
    return data?.publicUrl || '';
  } catch (err) {
    console.warn('Supabase Storage upload exception:', err);
    return '';
  }
}

async function uploadAllPendingQuizImagesToSupabase(quizObj, onProgress = null) {
  if (!isSupabaseConfigured() || !quizObj || !Array.isArray(quizObj.questions)) {
    return { uploaded: 0, failed: 0 };
  }
  const tasks = [];
  quizObj.questions.forEach((qItem, qi) => {
    if (!qItem) return;
    if (typeof qItem.imageUrl === 'string' && qItem.imageUrl.startsWith('data:image/')) {
      tasks.push({ kind: 'question', qItem, qi, dataUrl: qItem.imageUrl });
    }
    if (Array.isArray(qItem.optionImages)) {
      qItem.optionImages.forEach((oImg, oi) => {
        if (typeof oImg === 'string' && oImg.startsWith('data:image/')) {
          tasks.push({ kind: 'option', qItem, qi, oi, dataUrl: oImg });
        }
      });
    }
  });
  if (tasks.length === 0) return { uploaded: 0, failed: 0 };

  let uploaded = 0;
  let failed = 0;
  const runOne = async (t) => {
    const mimeMatch = t.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const isOpt = t.kind === 'option';
    const letter = isOpt ? getChoiceLetter(t.oi) : '';
    const label = isOpt ? `${quizObj.id}_Q${t.qi + 1}_Opt${letter}` : `${quizObj.id}_Q${t.qi + 1}`;
    const publicUrl = await uploadDataUrlToSupabaseStorage(t.dataUrl, quizObj.title || quizObj.id, label, mimeType);
    if (publicUrl) {
      localImageDataUrlCache[publicUrl] = t.dataUrl;
      if (isOpt) {
        t.qItem.optionImages[t.oi] = publicUrl;
      } else {
        t.qItem.imageUrl = publicUrl;
      }
      uploaded++;
    } else {
      failed++;
    }
    if (onProgress) onProgress(uploaded + failed, tasks.length);
  };

  const BATCH_SIZE = 6;
  for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
    await Promise.all(tasks.slice(i, i + BATCH_SIZE).map(runOne));
  }
  return { uploaded, failed };
}

function mapSupabaseRoomToApp(row) {
  return {
    code: String(row.room_code || '').toUpperCase().trim(),
    name: row.room_name || row.room_code || '',
    department: row.department || 'ทั่วไป',
    ownerEmpId: row.owner_emp_id || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || ''
  };
}

function mapSupabaseQuizToApp(row) {
  const cleanTitle = String(row.title || '').trim().replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || String(row.title || '').trim();
  const questions = Array.isArray(row.questions_json) ? row.questions_json : [];
  return {
    id: row.quiz_id,
    title: cleanTitle,
    subject: row.subject || 'ทั่วไป',
    shareCode: row.share_code || '',
    passPercent: row.pass_percent !== null && row.pass_percent !== undefined ? Number(row.pass_percent) : 80,
    createdBy: row.created_by || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
    questions: questions
  };
}

function mapSupabaseSessionToApp(row) {
  return {
    id: row.session_id,
    roomCode: String(row.room_code || '').toUpperCase().trim(),
    quizId: row.quiz_id,
    quizTitle: row.quiz_title || '',
    trainerUsername: row.trainer_username || '',
    activityType: row.activity_type || 'quiz',
    status: row.status || 'active',
    settings: (row.settings_json && typeof row.settings_json === 'object') ? row.settings_json : {},
    startedAt: row.started_at || '',
    endedAt: row.ended_at || ''
  };
}

function mapSupabaseResponseToApp(row) {
  return {
    id: row.response_id,
    sessionId: row.session_id,
    roomCode: String(row.room_code || '').toUpperCase().trim(),
    quizId: row.quiz_id || '',
    quizTitle: row.quiz_title || '',
    studentId: row.student_id,
    studentName: row.student_name,
    department: row.department || '',
    teamName: row.team_name || '',
    answers: (row.answers_json && typeof row.answers_json === 'object') ? row.answers_json : {},
    orderedAnswerLabels: Array.isArray(row.ordered_answer_labels) ? row.ordered_answer_labels : [],
    score: Number(row.score || 0),
    percent: Number(row.percent || 0),
    passCriteria: row.pass_criteria !== null && row.pass_criteria !== undefined ? Number(row.pass_criteria) : 80,
    firstAttemptPercent: row.first_attempt_percent !== null && row.first_attempt_percent !== undefined ? Number(row.first_attempt_percent) : Number(row.percent || 0),
    passedPercent: row.passed_percent ?? '',
    passStatus: row.pass_status || '',
    attemptCount: Math.max(1, Number(row.attempt_count || 1)),
    tabSwitches: Number(row.tab_switches || 0),
    monitoringLog: Array.isArray(row.monitoring_log) ? row.monitoring_log : [],
    completed: Boolean(row.completed || row.finished_at),
    startedAt: row.started_at || '',
    finishedAt: row.finished_at || '',
    elapsedMs: Number(row.elapsed_ms || 0),
    updatedAt: row.updated_at || ''
  };
}

function mapSupabaseReportToApp(row) {
  if (row.report_json && typeof row.report_json === 'object' && row.report_json.id) {
    const rp = Object.assign({}, row.report_json);
    if (!rp.createdBy && row.created_by) rp.createdBy = row.created_by;
    if (Array.isArray(rp.responses)) rp.responses = sortStudentResponsesAsc(rp.responses);
    return rp;
  }
  return {
    id: row.report_id,
    sessionId: row.session_id || '',
    roomCode: String(row.room_code || '').toUpperCase().trim(),
    quizId: row.quiz_id || '',
    quizTitle: row.quiz_title || 'Exam Report',
    createdBy: row.created_by || '',
    finishedAt: row.finished_at || '',
    avgPercent: Number(row.avg_percent || 0),
    passRatePercent: Number(row.pass_rate_percent || 0),
    questions: [],
    responses: []
  };
}

async function saveRoomToSupabase(room, opts = {}) {
  const sb = getSupabaseClient();
  if (!sb || !room || !room.code) return false;
  try {
    const code = String(room.code).toUpperCase().trim();
    const fallbackOwner = opts.fallbackOwner !== undefined
      ? opts.fallbackOwner
      : (getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME);
    const { error } = await sb.from('exam_rooms').upsert({
      room_code: code,
      room_name: room.name || code,
      department: room.department || 'ทั่วไป',
      owner_emp_id: String(room.ownerEmpId || fallbackOwner || MASTER_ADMIN_USERNAME).trim(),
      updated_at: room.updatedAt || new Date().toISOString()
    }, { onConflict: 'room_code' });
    return !error;
  } catch (e) {
    return false;
  }
}

async function deleteRoomFromSupabase(roomCode) {
  const sb = getSupabaseClient();
  if (!sb || !roomCode) return false;
  try {
    const { error } = await sb.from('exam_rooms').delete().eq('room_code', String(roomCode).toUpperCase().trim());
    return !error;
  } catch (e) {
    return false;
  }
}

async function saveQuizToSupabase(quiz, opts = {}) {
  const sb = getSupabaseClient();
  if (!sb || !quiz || !quiz.id) return false;
  try {
    const cleanTitle = String(quiz.title || '').trim().replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || 'Untitled Quiz';
    const cleanQuestions = (quiz.questions || []).map(q => {
      const copy = Object.assign({}, q);
      delete copy._uploadingDrive;
      delete copy._uploadingOptionCount;
      return copy;
    });
    const now = new Date().toISOString();
    const fallbackOwner = opts.fallbackOwner !== undefined
      ? opts.fallbackOwner
      : (getCurrentTrainerUsername() || MASTER_ADMIN_USERNAME);
    const isAlreadySynced = Boolean(opts.syncedToSheet);
    const { error } = await sb.from('exam_quizzes').upsert({
      quiz_id: String(quiz.id),
      title: cleanTitle,
      subject: quiz.subject || 'ทั่วไป',
      share_code: quiz.shareCode || ('HANA-' + Math.floor(100000 + Math.random() * 900000)),
      pass_percent: quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80,
      question_count: cleanQuestions.length,
      questions_json: cleanQuestions,
      created_by: String(quiz.createdBy || fallbackOwner || MASTER_ADMIN_USERNAME).trim(),
      synced_to_sheet: isAlreadySynced,
      synced_to_sheet_at: isAlreadySynced ? now : null,
      updated_at: quiz.updatedAt || now
    }, { onConflict: 'quiz_id' });
    if (error) {
      console.warn('Supabase saveQuiz error:', error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.warn('Supabase saveQuiz exception:', e);
    return false;
  }
}

async function deleteQuizFromSupabase(quizId) {
  const sb = getSupabaseClient();
  if (!sb || !quizId) return false;
  try {
    const { error } = await sb.from('exam_quizzes').delete().eq('quiz_id', String(quizId));
    return !error;
  } catch (e) {
    return false;
  }
}

async function fetchQuizByIdFromSupabase(quizId) {
  const sb = getSupabaseClient();
  if (!sb || !quizId) return null;
  try {
    const { data, error } = await sb
      .from('exam_quizzes')
      .select('*')
      .eq('quiz_id', String(quizId))
      .maybeSingle();
    if (error || !data) return null;
    return mapSupabaseQuizToApp(data);
  } catch (e) {
    return null;
  }
}

async function startSessionInSupabase(session) {
  const sb = getSupabaseClient();
  if (!sb || !session || !session.id) return false;
  try {
    const roomCode = String(session.roomCode || 'THANAT01').toUpperCase().trim();
    const now = new Date().toISOString();
    await sb
      .from('exam_sessions')
      .update({ status: 'finished', ended_at: now, updated_at: now })
      .eq('room_code', roomCode)
      .in('status', ['active', 'paused']);

    const { error } = await sb.from('exam_sessions').upsert({
      session_id: String(session.id),
      room_code: roomCode,
      quiz_id: String(session.quizId || ''),
      quiz_title: session.quizTitle || '',
      activity_type: session.activityType || 'quiz',
      status: session.status || 'active',
      trainer_username: String(session.trainerUsername || getCurrentTrainerUsername() || '').trim(),
      settings_json: session.settings || {},
      started_at: session.startedAt || now,
      updated_at: now
    }, { onConflict: 'session_id' });
    return !error;
  } catch (e) {
    return false;
  }
}

async function updateSessionStatusInSupabase(sessionId, status, settings) {
  const sb = getSupabaseClient();
  if (!sb || !sessionId) return false;
  try {
    const now = new Date().toISOString();
    const patch = { updated_at: now };
    if (status) patch.status = status;
    if (settings) patch.settings_json = settings;
    if (status === 'finished' || status === 'cleared') patch.ended_at = now;
    const { error } = await sb.from('exam_sessions').update(patch).eq('session_id', String(sessionId));
    return !error;
  } catch (e) {
    return false;
  }
}

async function clearLiveSessionInSupabase(sessionId, roomCode) {
  const sb = getSupabaseClient();
  if (!sb) return false;
  try {
    const now = new Date().toISOString();
    if (sessionId) {
      await sb.from('exam_sessions').update({ status: 'cleared', ended_at: now, updated_at: now }).eq('session_id', String(sessionId));
    } else if (roomCode) {
      await sb.from('exam_sessions').update({ status: 'cleared', ended_at: now, updated_at: now }).eq('room_code', String(roomCode).toUpperCase().trim()).neq('status', 'cleared');
    }
    return true;
  } catch (e) {
    return false;
  }
}

async function fetchSessionByRoomFromSupabase(roomCode, knownQuizId = '') {
  const sb = getSupabaseClient();
  if (!sb || !roomCode) return null;
  try {
    const code = String(roomCode).toUpperCase().trim();
    const { data: sessions, error } = await sb
      .from('exam_sessions')
      .select('*')
      .eq('room_code', code)
      .in('status', ['active', 'paused'])
      .order('started_at', { ascending: false })
      .limit(1);
    if (error) return { status: 'error', message: error.message };
    if (!sessions || sessions.length === 0) return { status: 'empty' };

    const session = mapSupabaseSessionToApp(sessions[0]);
    if (knownQuizId && String(knownQuizId) === String(session.quizId)) {
      return { status: 'ok', session, quiz: null, quizAlreadyKnown: true };
    }
    const quiz = await fetchQuizByIdFromSupabase(session.quizId);
    return { status: 'ok', session, quiz };
  } catch (e) {
    return { status: 'error', message: String(e) };
  }
}

async function fetchStudentProgressFromCloud(sessionId, roomCode, studentId, rawEmpId) {
  const sb = getSupabaseClient();
  if (sb) {
    try {
      let targetSessionId = String(sessionId || '').trim();
      const code = String(roomCode || '').toUpperCase().trim();
      if (!targetSessionId && code) {
        const { data: sList } = await sb
          .from('exam_sessions')
          .select('session_id')
          .eq('room_code', code)
          .in('status', ['active', 'paused'])
          .order('started_at', { ascending: false })
          .limit(1);
        if (sList && sList.length > 0) targetSessionId = String(sList[0].session_id);
      }
      if (targetSessionId) {
        const stuIdUpper = String(studentId || '').trim().toUpperCase();
        const empClean = String(rawEmpId || '').trim().toUpperCase();
        const empNoZero = empClean.replace(/^0+/, '');
        const { data: rRows, error } = await sb
          .from('exam_responses')
          .select('*')
          .eq('session_id', targetSessionId)
          .order('started_at', { ascending: true });
        if (!error && Array.isArray(rRows)) {
          const matches = rRows
            .filter(row => {
              const rStu = String(row.student_id || '').trim().toUpperCase();
              const rName = String(row.student_name || '').trim().toUpperCase();
              if (stuIdUpper && rStu === stuIdUpper) return true;
              if (empClean && (rStu === ('EMP_' + empNoZero) || rStu === ('EMP_' + empClean) || rName.startsWith(empClean))) return true;
              if (empNoZero && rName.replace(/^0+/, '').startsWith(empNoZero)) return true;
              return false;
            })
            .map(mapSupabaseResponseToApp);

          if (matches.length > 0) {
            const answered = matches.filter(m => m.completed || Object.keys(m.answers || {}).length > 0);
            const latest = matches[matches.length - 1];
            const firstPct = answered.length > 0 ? answered[0].firstAttemptPercent : matches[0].firstAttemptPercent;
            const anyPassed = answered.some(m =>
              String(m.passStatus || '').includes('ผ่าน (PASS)') ||
              (m.passedPercent !== '' && m.passedPercent !== undefined && m.passedPercent !== 'ยังไม่ผ่าน') ||
              Number(m.percent || 0) >= Number(m.passCriteria || 80)
            );
            return {
              status: 'ok',
              found: true,
              response: latest,
              totalAttempts: answered.length,
              firstAttemptPercent: firstPct,
              alreadyPassed: anyPassed
            };
          }
          return { status: 'ok', found: false, response: null, totalAttempts: 0 };
        }
      }
    } catch (e) {
      console.warn('Supabase getStudentProgress warning:', e);
    }
  }

  if (appSettings.gasWebAppUrl) {
    return await callGoogleScript({
      action: 'getStudentProgress',
      session_id: sessionId,
      room_code: roomCode,
      student_id: studentId,
      emp_id: rawEmpId
    });
  }
  return { status: 'ok', found: false, response: null, totalAttempts: 0 };
}

async function saveReportToSupabase(reportObj) {
  const sb = getSupabaseClient();
  if (!sb || !reportObj || !reportObj.id) return false;
  try {
    const bestByEmp = new Map();
    (reportObj.responses || []).forEach(r => {
      const k = getResponseEmployeeKey(r);
      if (!bestByEmp.has(k) || Number(r.percent || 0) >= Number(bestByEmp.get(k).percent || 0)) {
        bestByEmp.set(k, r);
      }
    });
    const uniqueStuCount = bestByEmp.size;
    const now = new Date().toISOString();
    const { error } = await sb.from('exam_reports').upsert({
      report_id: String(reportObj.id),
      session_id: String(reportObj.sessionId || ''),
      room_code: String(reportObj.roomCode || '').toUpperCase().trim(),
      quiz_id: String(reportObj.quizId || ''),
      quiz_title: reportObj.quizTitle || '',
      created_by: String(reportObj.createdBy || '').trim(),
      student_count: uniqueStuCount,
      avg_percent: Number(reportObj.avgPercent || 0),
      pass_rate_percent: Number(reportObj.passRatePercent || 0),
      report_json: reportObj,
      synced_to_sheet: false,
      finished_at: reportObj.finishedAt || now,
      updated_at: now
    }, { onConflict: 'report_id' });
    return !error;
  } catch (e) {
    return false;
  }
}

async function deleteReportFromSupabase(reportId) {
  const sb = getSupabaseClient();
  if (!sb || !reportId) return false;
  try {
    const { error } = await sb.from('exam_reports').delete().eq('report_id', String(reportId));
    return !error;
  } catch (e) {
    return false;
  }
}

// ================= SUPABASE REALTIME WEBSOCKET CHANNEL (INSTANT <100MS PUSH) =================
let activeSupabaseLiveChannel = null;
let activeSupabaseLiveTopic = '';
let activeSupabaseSenderChannels = new Map();

function resetSupabaseLiveSubscriptions() {
  const sb = cachedSupabaseClient;
  if (sb) {
    try {
      if (activeSupabaseLiveChannel) sb.removeChannel(activeSupabaseLiveChannel);
      activeSupabaseSenderChannels.forEach(ch => sb.removeChannel(ch));
    } catch (e) {}
  }
  activeSupabaseLiveChannel = null;
  activeSupabaseLiveTopic = '';
  activeSupabaseSenderChannels.clear();
}

function handleIncomingRealtimeResponse(respObj) {
  if (!respObj || !appState.activeSession) return;
  if (String(respObj.sessionId) !== String(appState.activeSession.id)) return;
  const clearedSet = new Set(appState.clearedSessionIds || []);
  if (clearedSet.has(respObj.sessionId)) return;

  mergeRemoteSessionResponsesIntoState([respObj], appState.activeSession.id, clearedSet);
  saveAppState(false);
  if (document.getElementById('view-live')?.classList.contains('active')) {
    renderLiveResultsTable();
  }
}

function handleIncomingRealtimeSession(sessObj) {
  if (!sessObj || !sessObj.roomCode) return;
  const isStudentViewOpen = document.getElementById('view-student')?.classList.contains('active');
  const myRoom = (isStudentViewOpen
    ? (currentStudent.roomCode || String(document.getElementById('stuRoomInput')?.value || getTabRoomCode()))
    : getTabRoomCode()
  ).toUpperCase().trim();
  if (String(sessObj.roomCode).toUpperCase().trim() !== myRoom) return;

  const clearedSet = new Set(appState.clearedSessionIds || []);
  if (sessObj.status === 'cleared' || sessObj.status === 'finished' || clearedSet.has(sessObj.id)) {
    if (appState.activeSession && String(appState.activeSession.id) === String(sessObj.id)) {
      if (!isStudentViewOpen) {
        appState.activeSession = null;
        if (appState.activeSessionsByRoom) delete appState.activeSessionsByRoom[myRoom];
        saveAppState(false);
        renderLiveResultsTable();
      }
    }
    return;
  }

  if (isStudentViewOpen || isSessionVisibleToCurrentTrainer(sessObj)) {
    appState.activeSession = Object.assign({}, appState.activeSession || {}, sessObj);
    if (!appState.activeSessionsByRoom || typeof appState.activeSessionsByRoom !== 'object') {
      appState.activeSessionsByRoom = {};
    }
    appState.activeSessionsByRoom[myRoom] = appState.activeSession;
    saveAppState(false);
    syncStudentTeacherPacedIfActive();
    updateStudentDetectedQuizBanner();
  }
}

function ensureSupabaseLiveSubscription() {
  const sb = getSupabaseClient();
  if (!sb) return;
  const isStudentViewOpen = document.getElementById('view-student')?.classList.contains('active');
  const room = (isStudentViewOpen
    ? (currentStudent.roomCode || String(document.getElementById('stuRoomInput')?.value || getTabRoomCode()))
    : getTabRoomCode()
  ).toUpperCase().trim();
  if (!room) return;

  const sessId = appState.activeSession?.id || '';
  const desiredTopic = `hana-live-room:${room}::${sessId}`;
  if (activeSupabaseLiveChannel && activeSupabaseLiveTopic === desiredTopic) return;

  if (activeSupabaseLiveChannel) {
    try { sb.removeChannel(activeSupabaseLiveChannel); } catch (e) {}
    activeSupabaseLiveChannel = null;
  }

  activeSupabaseLiveTopic = desiredTopic;
  const channelName = `hana-room-${room}`;
  let ch = sb.channel(channelName, {
    config: { broadcast: { self: false, ack: false } }
  });

  ch = ch
    .on('broadcast', { event: 'response_upsert' }, (msg) => {
      if (msg?.payload?.response) {
        handleIncomingRealtimeResponse(msg.payload.response);
      }
    })
    .on('broadcast', { event: 'session_update' }, (msg) => {
      if (msg?.payload?.session) {
        handleIncomingRealtimeSession(msg.payload.session);
      }
    })
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'exam_responses',
      ...(sessId ? { filter: `session_id=eq.${sessId}` } : {})
    }, (payload) => {
      if (payload?.new && payload.new.response_id) {
        handleIncomingRealtimeResponse(mapSupabaseResponseToApp(payload.new));
      }
    })
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'exam_sessions',
      filter: `room_code=eq.${room}`
    }, (payload) => {
      if (payload?.new && payload.new.session_id) {
        handleIncomingRealtimeSession(mapSupabaseSessionToApp(payload.new));
      }
    });

  ch.subscribe();
  activeSupabaseLiveChannel = ch;
}

async function broadcastRealtimeLiveEvent(roomCode, eventName, payloadObj) {
  const sb = getSupabaseClient();
  if (!sb || !roomCode) return;
  const code = String(roomCode).toUpperCase().trim();
  const channelName = `hana-room-${code}`;

  if (activeSupabaseLiveChannel && activeSupabaseLiveTopic.startsWith(`hana-live-room:${code}::`)) {
    try {
      activeSupabaseLiveChannel.send({
        type: 'broadcast',
        event: eventName,
        payload: payloadObj
      });
      return;
    } catch (e) {}
  }

  let sender = activeSupabaseSenderChannels.get(channelName);
  if (!sender) {
    sender = sb.channel(channelName, { config: { broadcast: { self: false, ack: false } } });
    activeSupabaseSenderChannels.set(channelName, sender);
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 450);
      sender.subscribe((status) => {
        if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
  }
  try {
    sender.send({
      type: 'broadcast',
      event: eventName,
      payload: payloadObj
    });
  } catch (e) {}
}

let lastAppsScriptBridgeSyncMs = 0;
let appsScriptBridgeInFlight = false;

async function triggerAppsScriptSyncFromSupabase(notify = false, extraParams = {}) {
  if (!appSettings.gasWebAppUrl) return null;
  const now = Date.now();
  if (!notify && appsScriptBridgeInFlight && !extraParams.include_reports) {
    return null;
  }
  if (!notify && !extraParams.include_reports && !extraParams.quiz_id && (now - lastAppsScriptBridgeSyncMs < 2500)) {
    return null;
  }
  lastAppsScriptBridgeSyncMs = now;
  appsScriptBridgeInFlight = true;
  try {
    const res = await callGoogleScript(Object.assign({
      action: 'syncFromSupabase'
    }, extraParams));
    if (notify) {
      if (res && res.status === 'ok') {
        showToast(`✅ Apps Script ดึงข้อมูลจาก Supabase บันทึกลง Google Sheet เรียบร้อยแล้ว! (อัปเดต ${res.syncedResponses || 0} รายการ)`);
      } else {
        showToast('⚠️ กรุณานำโค้ด Code.gs เวอร์ชันล่าสุดไปวางและกด Deploy New Version ใน Apps Script เพื่อเปิดซิงก์จาก Supabase อัตโนมัติ');
      }
    }
    return res;
  } finally {
    appsScriptBridgeInFlight = false;
  }
}

async function triggerManualSupabaseToSheetReportSync() {
  showToast('📊 กำลังสั่ง Apps Script ดึงข้อมูลข้อสอบและคะแนนจาก Supabase เข้า Google Sheet เดิม...');
  await triggerAppsScriptSyncFromSupabase(true, {
    session_id: appState.activeSession?.id || '',
    include_reports: true,
    force_all: true
  });
}

let hasCompletedInitialSheetMigrationThisTab = false;

function mergeCloudDatasetIntoAppState(data, clearedSet) {
  const remoteQuizIds = new Set();
  const quizzesNeedingAutoPush = [];

  if (Array.isArray(data.quizzes) && data.quizzes.length > 0) {
    data.quizzes.forEach(remoteQ => {
      if (!remoteQ || !remoteQ.id) return;
      remoteQuizIds.add(remoteQ.id);

      const rawRemoteTitle = String(remoteQ.title || '').trim();
      const remoteHadLegacyPrefix = /^(?:Exam|Quiz)[\s_-]+/i.test(rawRemoteTitle);
      if (remoteHadLegacyPrefix) {
        remoteQ.title = rawRemoteTitle.replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim() || rawRemoteTitle;
      }

      const idx = appState.quizzes.findIndex(localQ => localQ.id === remoteQ.id);
      if (idx !== -1) {
        const localQuiz = appState.quizzes[idx];
        const localHealth = inspectQuizSyncHealth(localQuiz);
        const remoteHealth = inspectQuizSyncHealth(remoteQ);

        const hasMoreLocalQuestions = localHealth.questionCount > remoteHealth.questionCount;
        const hasMoreLocalMedia = localHealth.totalMediaCount > remoteHealth.totalMediaCount;
        const isLocalNewerTimestamp = localHealth.updatedMs > 0 && remoteHealth.updatedMs > 0 && (localHealth.updatedMs > remoteHealth.updatedMs + 1500);

        if (hasMoreLocalQuestions || hasMoreLocalMedia || isLocalNewerTimestamp) {
          if (!localQuiz.createdBy && remoteQ.createdBy) {
            localQuiz.createdBy = remoteQ.createdBy;
          }
          const cleanLocalTitle = String(localQuiz.title || '').trim().replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim();
          if (cleanLocalTitle) localQuiz.title = cleanLocalTitle;
          quizzesNeedingAutoPush.push(localQuiz);
        } else {
          const localQs = localQuiz.questions || [];
          const remoteQs = remoteQ.questions || [];
          remoteQs.forEach((rq, qi) => {
            if (!rq.imageUrl && localQs[qi]?.imageUrl) rq.imageUrl = localQs[qi].imageUrl;
            const hasRemoteOpt = Array.isArray(rq.optionImages) && rq.optionImages.some(Boolean);
            const hasLocalOpt = Array.isArray(localQs[qi]?.optionImages) && localQs[qi].optionImages.some(Boolean);
            if (!hasRemoteOpt && hasLocalOpt) rq.optionImages = localQs[qi].optionImages;
          });
          if (!remoteQ.createdBy && localQuiz.createdBy) {
            remoteQ.createdBy = localQuiz.createdBy;
          }
          if (!remoteHadLegacyPrefix) {
            remoteQ._cloudSyncedFingerprint = computeQuizSyncFingerprint(remoteQ);
          } else {
            quizzesNeedingAutoPush.push(remoteQ);
          }
          appState.quizzes[idx] = remoteQ;
        }
      } else {
        if (!remoteHadLegacyPrefix) {
          remoteQ._cloudSyncedFingerprint = computeQuizSyncFingerprint(remoteQ);
        } else {
          quizzesNeedingAutoPush.push(remoteQ);
        }
        appState.quizzes.push(remoteQ);
      }
    });
  }

  (appState.quizzes || []).forEach(localQ => {
    if (!localQ || !localQ.id || remoteQuizIds.has(localQ.id)) return;
    const isUntouchedSeedDemo = SEED_DEMO_QUIZ_IDS.has(localQ.id) && !localQ._userModified;
    if (!isUntouchedSeedDemo) {
      quizzesNeedingAutoPush.push(localQ);
    }
  });

  if (Array.isArray(data.rooms) && data.rooms.length > 0) {
    data.rooms.forEach(remoteRm => {
      if (!remoteRm || !remoteRm.code) return;
      const localIdx = appState.rooms.findIndex(r => String(r.code).toUpperCase() === String(remoteRm.code).toUpperCase());
      if (localIdx === -1) {
        appState.rooms.push(remoteRm);
      } else if (remoteRm.ownerEmpId && !appState.rooms[localIdx].ownerEmpId) {
        appState.rooms[localIdx].ownerEmpId = remoteRm.ownerEmpId;
      }
    });
  }
  if (Array.isArray(data.reports) && data.reports.length > 0) {
    if (!Array.isArray(appState.reports)) appState.reports = [];
    data.reports.forEach(remoteRp => {
      if (!remoteRp || !remoteRp.id) return;
      const existIdx = appState.reports.findIndex(r => r.id === remoteRp.id || (remoteRp.sessionId && r.sessionId === remoteRp.sessionId));
      if (existIdx === -1) {
        appState.reports.push(remoteRp);
      } else if (!appState.reports[existIdx].responses?.length && remoteRp.responses?.length) {
        appState.reports[existIdx] = remoteRp;
      }
    });
    appState.reports.sort((a, b) => String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')));
  }
  if (Array.isArray(data.sessions) && data.sessions.length > 0) {
    if (!appState.activeSessionsByRoom || typeof appState.activeSessionsByRoom !== 'object') {
      appState.activeSessionsByRoom = {};
    }
    data.sessions.forEach(s => {
      if (!s || s.status === 'finished' || s.status === 'cleared' || clearedSet.has(s.id)) return;
      const rUp = String(s.roomCode || '').toUpperCase().trim();
      if (rUp) appState.activeSessionsByRoom[rUp] = s;
    });
    const myTabRoom = getTabRoomCode();
    const mySess = appState.activeSessionsByRoom[myTabRoom];
    if (mySess && isSessionVisibleToCurrentTrainer(mySess)) {
      appState.activeSession = mySess;
    }
  }
  if (Array.isArray(data.responses) && appState.activeSession) {
    mergeRemoteSessionResponsesIntoState(data.responses, appState.activeSession.id, clearedSet);
  }

  return { remoteQuizIds, quizzesNeedingAutoPush };
}

async function pullAllDataFromGoogleSheets(notify = false) {
  const clearedSet = new Set(appState.clearedSessionIds || []);
  const sb = getSupabaseClient();

  // 1. ดึงข้อมูลหลักจาก Supabase ความเร็วสูงก่อน (< 150ms)
  if (sb) {
    try {
      const [roomsRes, quizzesRes, sessionsRes, reportsRes] = await Promise.all([
        sb.from('exam_rooms').select('*'),
        sb.from('exam_quizzes').select('*').order('updated_at', { ascending: false }),
        sb.from('exam_sessions').select('*').in('status', ['active', 'paused']).order('started_at', { ascending: true }),
        sb.from('exam_reports').select('*').order('finished_at', { ascending: false }).limit(60)
      ]);

      const sbQuizIds = new Set((quizzesRes.data || []).map(r => String(r.quiz_id)));
      const sbRoomCodes = new Set((roomsRes.data || []).map(r => String(r.room_code || '').toUpperCase().trim()));

      const sbDataset = {
        rooms: (roomsRes.data || []).map(mapSupabaseRoomToApp),
        quizzes: (quizzesRes.data || []).map(mapSupabaseQuizToApp),
        sessions: (sessionsRes.data || []).map(mapSupabaseSessionToApp),
        responses: [],
        reports: (reportsRes.data || []).map(mapSupabaseReportToApp)
      };

      const { quizzesNeedingAutoPush } = mergeCloudDatasetIntoAppState(sbDataset, clearedSet);

      if (appState.activeSession && !clearedSet.has(appState.activeSession.id)) {
        const { data: activeResps } = await sb
          .from('exam_responses')
          .select('*')
          .eq('session_id', String(appState.activeSession.id))
          .order('started_at', { ascending: true });
        if (Array.isArray(activeResps)) {
          mergeRemoteSessionResponsesIntoState(activeResps.map(mapSupabaseResponseToApp), appState.activeSession.id, clearedSet);
        }
      }

      saveAppState(false);
      ensureSupabaseLiveSubscription();
      renderQuizLibrary();
      renderRoomsManagement();
      renderLiveResultsTable();
      renderReportsList();
      if (notify) showToast('⚡ ดึงข้อมูลชุดข้อสอบ ห้องสอบ และผลสดจาก Supabase เรียบร้อยแล้ว!');

      if (quizzesNeedingAutoPush.length > 0) {
        autoSyncPendingQuizzesInBackground(quizzesNeedingAutoPush);
      }

      // 2. ซิงก์ย้ายชุดข้อสอบและห้องสอบเดิมจาก Google Sheets ขึ้น Supabase อัตโนมัติในเบื้องหลัง (เฉพาะครั้งแรกที่เปิดแท็บ) เพื่อไม่ให้ข้อสอบเดิมหาย!
      if (appSettings.gasWebAppUrl && (!hasCompletedInitialSheetMigrationThisTab || sbQuizIds.size === 0)) {
        hasCompletedInitialSheetMigrationThisTab = true;
        callGoogleScript({ action: 'getAllData' }).then(async (sheetData) => {
          if (!sheetData || sheetData.status !== 'ok') return;
          let importedAny = false;
          const quizzesToBackfill = [];
          (sheetData.quizzes || []).forEach(sq => {
            if (!sq || !sq.id) return;
            if (!sbQuizIds.has(String(sq.id))) {
              quizzesToBackfill.push(sq);
              if (!appState.quizzes.some(lq => lq.id === sq.id)) {
                appState.quizzes.push(sq);
                importedAny = true;
              }
            }
          });
          for (const rm of (sheetData.rooms || [])) {
            if (!rm || !rm.code) continue;
            const cUp = String(rm.code).toUpperCase().trim();
            if (!sbRoomCodes.has(cUp)) {
              await saveRoomToSupabase(rm, { fallbackOwner: MASTER_ADMIN_USERNAME });
              if (!appState.rooms.some(lr => String(lr.code).toUpperCase() === cUp)) {
                appState.rooms.push(rm);
                importedAny = true;
              }
            }
          }
          if (importedAny) {
            saveAppState(false);
            renderQuizLibrary();
            renderRoomsManagement();
          }
          for (const bq of quizzesToBackfill) {
            await uploadAllPendingQuizImagesToSupabase(bq);
            await saveQuizToSupabase(bq, { fallbackOwner: MASTER_ADMIN_USERNAME, syncedToSheet: true });
          }
        }).catch(() => {});
      }
      return;
    } catch (sbErr) {
      console.warn('Supabase pull fallback to Google Sheets:', sbErr);
    }
  }

  // Fallback กรณีไม่ได้ใช้ Supabase
  if (!appSettings.gasWebAppUrl) return;
  const data = await callGoogleScript({ action: 'getAllData' });
  if (data && data.status === 'ok') {
    const { quizzesNeedingAutoPush } = mergeCloudDatasetIntoAppState(data, clearedSet);
    saveAppState(false);
    renderQuizLibrary();
    renderRoomsManagement();
    renderLiveResultsTable();
    renderReportsList();
    if (notify) showToast('✅ ดึงข้อมูลชุดข้อสอบและห้องสอบล่าสุดจาก Google Sheets เรียบร้อยแล้ว!');
    if (quizzesNeedingAutoPush.length > 0) {
      autoSyncPendingQuizzesInBackground(quizzesNeedingAutoPush);
    }
  }
}

async function testGoogleSheetConnection() {
  const sbUrlEl = document.getElementById('settingSupabaseUrl');
  const sbKeyEl = document.getElementById('settingSupabaseKey');
  if (sbUrlEl) appSettings.supabaseUrl = sbUrlEl.value.trim();
  if (sbKeyEl) appSettings.supabaseKey = sbKeyEl.value.trim();
  cachedSupabaseClient = null;

  const url = document.getElementById('settingGasWebAppUrl').value.trim();
  const statusEl = document.getElementById('settingsTestStatus');
  statusEl.textContent = '⏳ กำลังทดสอบการเชื่อมต่อ Supabase Realtime และ Google Sheets...';

  let sbOk = false;
  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { error } = await sb.from('exam_rooms').select('room_code').limit(1);
      sbOk = !error;
    } catch (e) {}
  }

  let gasOk = false;
  if (url) {
    appSettings.gasWebAppUrl = url;
    const res = await callGoogleScript({ action: 'ping', force_setup: 1 });
    gasOk = Boolean(res && res.status === 'ok');
  }

  if (sbOk && gasOk) {
    statusEl.innerHTML = `<span style="color:#16a34a;font-weight:700;">✅ เชื่อมต่อสมบูรณ์ทั้ง Supabase Realtime (รับข้อสอบสด) และ Google Sheets (ซิงก์รายงานอัตโนมัติ)!</span>`;
    showToast('เชื่อมต่อ Supabase Realtime & Google Sheets สำเร็จ!');
    await syncAllToGoogleSheets();
  } else if (sbOk) {
    statusEl.innerHTML = `<span style="color:#0284c7;font-weight:700;">⚡ เชื่อมต่อ Supabase Realtime สำเร็จ! (กรุณาตรวจสอบการ Deploy Code.gs เพื่อให้ซิงก์รายงานเข้า Google Sheet)</span>`;
    showToast('เชื่อมต่อ Supabase Realtime สำเร็จ!');
  } else if (gasOk) {
    statusEl.innerHTML = `<span style="color:#16a34a;font-weight:700;">✅ เชื่อมต่อ Google Sheets สำเร็จ!</span>`;
  } else {
    statusEl.innerHTML = `<span style="color:#dc2626;">⚠️ ไม่สามารถเชื่อมต่อได้ กรุณาตรวจสอบ URL / Key ของ Supabase และตั้งค่า Apps Script Who has access = Anyone</span>`;
  }
}

async function syncQuizToGoogleSheet(quiz) {
  if (!appSettings.gasWebAppUrl || !quiz) return null;
  const cleanPayload = Object.assign({}, quiz);
  delete cleanPayload._cloudSyncedFingerprint;
  if (driveUploadKnownUnavailable) {
    cleanPayload.skipDriveUpload = true;
  }
  return await callGoogleScript({ action: 'saveQuiz', quiz: cleanPayload });
}

// ระบบส่งคำตอบความเร็วสูง: ยิงตรงเข้า Supabase + WebSocket Broadcast ทันที (< 100ms) แล้วค่อยสั่งให้ Apps Script ดึงไปทำรายงานลง Google Sheet เบื้องหลัง!
const pendingStudentSyncMap = new Map();
const unsentNewAttemptRespIds = new Set();
let isDrainingStudentSync = false;
let activeStudentSyncDrainPromise = Promise.resolve();

async function upsertResponseToSupabase(payloadToSend) {
  const sb = getSupabaseClient();
  if (!sb || !payloadToSend) return null;

  const sessionId = String(payloadToSend.sessionId || '');
  const studentId = String(payloadToSend.studentId || '');
  const respId = String(payloadToSend.id || ('RESP_' + Date.now()));
  const passCriteria = Number(payloadToSend.passPercent ?? payloadToSend.passCriteria ?? 80);
  const pct = Number(payloadToSend.percent || 0);
  const isPassedNow = pct >= passCriteria;
  const nowIso = new Date().toISOString();

  const empCodeMatch = String(payloadToSend.studentName || '').trim().match(/^(\d+)/);
  const empCode = empCodeMatch ? empCodeMatch[1] : '';

  const row = {
    response_id: respId,
    session_id: sessionId,
    room_code: String(payloadToSend.roomCode || '').toUpperCase().trim(),
    quiz_id: String(payloadToSend.quizId || ''),
    quiz_title: String(payloadToSend.quizTitle || '').trim().replace(/^(?:Exam|Quiz)[\s_-]+/i, '').trim(),
    student_id: studentId,
    emp_code: empCode,
    student_name: payloadToSend.studentName || studentId,
    department: payloadToSend.department || '',
    team_name: payloadToSend.teamName || '',
    answers_json: payloadToSend.answers || {},
    ordered_answer_labels: Array.isArray(payloadToSend.orderedAnswerLabels) ? payloadToSend.orderedAnswerLabels : [],
    score: Number(payloadToSend.score || 0),
    percent: pct,
    pass_criteria: passCriteria,
    first_attempt_percent: Number(payloadToSend.firstAttemptPercent ?? pct),
    passed_percent: isPassedNow ? String(pct) : (payloadToSend.passedPercent ? String(payloadToSend.passedPercent) : 'ยังไม่ผ่าน'),
    pass_status: isPassedNow ? 'ผ่าน (PASS)' : 'ไม่ผ่าน (FAIL)',
    attempt_count: Math.max(1, Number(payloadToSend.attemptCount || 1)),
    is_new_attempt: Boolean(payloadToSend.isNewAttempt),
    tab_switches: Number(payloadToSend.tabSwitches || 0),
    monitoring_log: Array.isArray(payloadToSend.monitoringLog) ? payloadToSend.monitoringLog : [],
    completed: Boolean(payloadToSend.completed),
    started_at: payloadToSend.startedAt || nowIso,
    finished_at: payloadToSend.completed ? (payloadToSend.finishedAt || nowIso) : null,
    elapsed_ms: Number(payloadToSend.elapsedMs || 0),
    synced_to_sheet: false,
    updated_at: nowIso
  };

  const { error } = await sb.from('exam_responses').upsert(row, { onConflict: 'response_id' });
  if (error) {
    console.warn('Supabase exam_responses upsert warning:', error.message);
    return null;
  }
  return { status: 'ok', attemptCount: row.attempt_count };
}

async function drainPendingStudentSyncs() {
  if (isDrainingStudentSync) return activeStudentSyncDrainPromise;
  isDrainingStudentSync = true;
  activeStudentSyncDrainPromise = (async () => {
    try {
      while (pendingStudentSyncMap.size > 0) {
        const firstEntry = pendingStudentSyncMap.entries().next().value;
        if (!firstEntry) break;
        const [respKey, job] = firstEntry;
        pendingStudentSyncMap.delete(respKey);

        const payloadToSend = job.payloadSnapshot;
        if (job.hasAnsweredAny && unsentNewAttemptRespIds.has(respKey)) {
          payloadToSend.isNewAttempt = true;
          unsentNewAttemptRespIds.delete(respKey);
        }

        if (isSupabaseConfigured()) {
          // 1) พุชขึ้นหน้า Live Results ของผู้สอนทันทีผ่าน WebSocket Broadcast (< 30ms)
          broadcastRealtimeLiveEvent(payloadToSend.roomCode, 'response_upsert', { response: payloadToSend });

          // 2) บันทึกข้อมูลจริงลงตาราง exam_responses บน Supabase (< 80ms ไม่มี ScriptLock!)
          const sbRes = await upsertResponseToSupabase(payloadToSend);
          if (sbRes && sbRes.status === 'ok') {
            // 3) เมื่อพนักงานส่งข้อสอบจบ (หรือตอบข้อแรกเพื่อจองแถวรายงาน) สั่ง Apps Script ดึงจาก Supabase ไปทำรายงานลง Google Sheet เบื้องหลังโดยไม่บล็อกผู้เข้าสอบ!
            const ansCnt = Object.keys(payloadToSend.answers || {}).length;
            if (payloadToSend.completed || ansCnt === 1) {
              triggerAppsScriptSyncFromSupabase(false, {
                session_id: payloadToSend.sessionId,
                quiz_id: payloadToSend.quizId
              });
            }
            continue;
          }
        }

        // Fallback กรณีไม่ได้ใช้ Supabase ให้ส่งตรงเข้า Apps Script เหมือนเดิม
        const syncRes = await callGoogleScript({
          action: 'submitAnswer',
          payload: payloadToSend
        });
        if (syncRes && syncRes.status === 'ok') {
          const liveTarget = (appState.responses || []).find(r => r && String(r.id) === respKey) || job.respRef;
          if (liveTarget) {
            if (syncRes.attemptCount !== undefined && Number(syncRes.attemptCount) > 0) {
              liveTarget.attemptCount = Number(syncRes.attemptCount);
            }
            if (Array.isArray(syncRes.attemptScores) && syncRes.attemptScores.length > 0) {
              liveTarget.attemptScores = syncRes.attemptScores
                .map(s => parseFloat(String(s).replace('%', '')))
                .filter(n => !isNaN(n));
              if (liveTarget.attemptScores.length > 0) {
                liveTarget.firstAttemptPercent = liveTarget.attemptScores[0];
              }
            }
            saveAppState(false);
          }
        }
      }
    } catch (err) {
      console.warn('Real-time coalesced sync error:', err);
    } finally {
      isDrainingStudentSync = false;
    }
  })();
  return activeStudentSyncDrainPromise;
}

function syncStudentResponseToGoogleSheet(resp, quiz) {
  if ((!isSupabaseConfigured() && !appSettings.gasWebAppUrl) || !resp || !quiz) return Promise.resolve();
  const respKey = String(resp.id || ('RESP_' + Date.now()));
  const passPercent = quiz?.passPercent !== undefined ? Number(quiz.passPercent) : 80;
  const answersClone = JSON.parse(JSON.stringify(resp.answers || {}));
  const orderedLabels = (quiz.questions || []).map((q, idx) => {
    const a = answersClone?.[idx];
    if (!a) return '-';
    return `${a.isCorrect ? '✓' : '✕'} ${a.value}`;
  });
  const hasAnsweredAny = Object.keys(answersClone).some(k => answersClone[k] && String(answersClone[k].value ?? '').trim() !== '');
  if (resp.isNewAttempt) {
    unsentNewAttemptRespIds.add(respKey);
    resp.isNewAttempt = false;
  }
  const sendIsNewAttempt = Boolean(hasAnsweredAny && unsentNewAttemptRespIds.has(respKey));

  const payloadSnapshot = Object.assign({}, resp, {
    id: respKey,
    answers: answersClone,
    isNewAttempt: sendIsNewAttempt,
    quizId: quiz.id,
    quizTitle: quiz.title,
    passPercent: passPercent,
    firstAttemptPercent: resp.firstAttemptPercent !== undefined ? resp.firstAttemptPercent : resp.percent,
    passedPercent: resp.passedPercent !== undefined ? resp.passedPercent : (resp.percent >= passPercent ? resp.percent : ''),
    attemptCount: resp.attemptCount || 1,
    orderedAnswerLabels: orderedLabels
  });

  pendingStudentSyncMap.set(respKey, {
    payloadSnapshot,
    hasAnsweredAny,
    respRef: resp
  });

  return drainPendingStudentSyncs();
}

async function manualSyncFromGoogleSheet() {
  showToast('🔄 กำลังดึงผลสดล่าสุดจาก Supabase และสั่ง Apps Script ซิงก์รายงานลง Google Sheet...');
  await pollLiveFromGoogleSheet(false);
  if (appSettings.gasWebAppUrl) {
    await triggerAppsScriptSyncFromSupabase(true, {
      session_id: appState.activeSession?.id || '',
      quiz_id: appState.activeSession?.quizId || '',
      include_reports: true
    });
  } else {
    showToast('⚡ อัปเดตผลสดจาก Supabase เรียบร้อยแล้ว!');
  }
}

let livePollInFlight = false;
let lastStudentTeacherPacedPollMs = 0;

async function pollLiveFromGoogleSheet(notify = false) {
  if (!isSupabaseConfigured() && !appSettings.gasWebAppUrl) return;
  if (livePollInFlight && !notify) return;

  const isStudentViewOpen = document.getElementById('view-student')?.classList.contains('active');
  if (isStudentViewOpen) {
    const loginStepVisible = document.getElementById('studentLoginStep')?.style.display !== 'none';
    const stuTypedRoom = String(document.getElementById('stuRoomInput')?.value || appSettings.roomCode || '').trim().toUpperCase();
    const curSess = appState.activeSession;
    const sessMatchesStuRoom = Boolean(curSess && String(curSess.roomCode || '').trim().toUpperCase() === stuTypedRoom);
    if (loginStepVisible && stuTypedRoom && (!curSess || !sessMatchesStuRoom || curSess.status === 'finished' || curSess.status === 'cleared')) {
      if (!studentRoomSyncInFlight) {
        await syncStudentRoomSessionFromCloud(stuTypedRoom);
      }
      return;
    }
    const isTeacherPaced = curSess && curSess.settings?.deliveryMethod === 'teacher_paced';
    if (!isTeacherPaced) return;
    const nowMs = Date.now();
    if (!notify && nowMs - lastStudentTeacherPacedPollMs < 2500) return;
    lastStudentTeacherPacedPollMs = nowMs;
  }

  if (!appState.activeSession && !notify) return;

  const activeRoom = (isStudentViewOpen ? (currentStudent.roomCode || String(document.getElementById('stuRoomInput')?.value || getTabRoomCode())) : getTabRoomCode()).toUpperCase().trim();
  const clearedSet = new Set(appState.clearedSessionIds || []);
  livePollInFlight = true;
  try {
    ensureSupabaseLiveSubscription();

    // 1) ดึงผลสดตรงจาก Supabase PostgREST (~40ms เสริมกับ WebSocket Realtime ให้ไม่มีทางหลุดแม้เน็ตกระตุก!)
    const sb = getSupabaseClient();
    if (sb) {
      let targetSess = appState.activeSession;
      if (!targetSess || String(targetSess.roomCode || '').toUpperCase() !== activeRoom) {
        const { data: sRows } = await sb
          .from('exam_sessions')
          .select('*')
          .eq('room_code', activeRoom)
          .in('status', ['active', 'paused'])
          .order('started_at', { ascending: false })
          .limit(1);
        if (sRows && sRows.length > 0) {
          const foundSess = mapSupabaseSessionToApp(sRows[0]);
          if (!clearedSet.has(foundSess.id) && (isStudentViewOpen || isSessionVisibleToCurrentTrainer(foundSess))) {
            if (!appState.quizzes.some(q => String(q.id) === String(foundSess.quizId))) {
              const qObj = await fetchQuizByIdFromSupabase(foundSess.quizId);
              if (qObj) appState.quizzes.unshift(qObj);
            }
            if (appState.quizzes.some(q => String(q.id) === String(foundSess.quizId))) {
              appState.activeSession = foundSess;
              if (!appState.activeSessionsByRoom || typeof appState.activeSessionsByRoom !== 'object') {
                appState.activeSessionsByRoom = {};
              }
              appState.activeSessionsByRoom[activeRoom] = foundSess;
              targetSess = foundSess;
              ensureSupabaseLiveSubscription();
            }
          }
        }
      } else if (isStudentViewOpen && targetSess.settings?.deliveryMethod === 'teacher_paced') {
        const { data: sRow } = await sb.from('exam_sessions').select('*').eq('session_id', String(targetSess.id)).maybeSingle();
        if (sRow) {
          appState.activeSession = mapSupabaseSessionToApp(sRow);
          targetSess = appState.activeSession;
        }
      }

      if (targetSess && !clearedSet.has(targetSess.id) && !isStudentViewOpen) {
        const { data: rRows, error } = await sb
          .from('exam_responses')
          .select('*')
          .eq('session_id', String(targetSess.id))
          .order('started_at', { ascending: true });
        if (!error && Array.isArray(rRows)) {
          mergeRemoteSessionResponsesIntoState(rRows.map(mapSupabaseResponseToApp), targetSess.id, clearedSet);
          saveAppState(false);
          if (document.getElementById('view-live')?.classList.contains('active')) {
            renderLiveResultsTable();
          }
          if (notify) showToast('⚡ ซิงค์รายชื่อและผลคะแนนสดจาก Supabase เรียบร้อยแล้ว!');
          return;
        }
      } else if (isStudentViewOpen) {
        syncStudentTeacherPacedIfActive();
        return;
      }
    }

    // Fallback กรณีไม่ได้ใช้ Supabase
    if (!appSettings.gasWebAppUrl) return;
    let data = await callGoogleScript({
      action: 'getLiveResponsesFast',
      session_id: appState.activeSession?.id || '',
      room_code: activeRoom
    });
    if (!data || (data.status !== 'ok' && data.status !== 'empty')) {
      const legacyAll = await callGoogleScript({ action: 'getAllData' });
      if (legacyAll && legacyAll.status === 'ok') {
        const roomSessions = (legacyAll.sessions || []).filter(s =>
          String(s.roomCode).toUpperCase() === activeRoom &&
          s.status !== 'finished' && s.status !== 'cleared' && !clearedSet.has(s.id) &&
          (isStudentViewOpen || isSessionVisibleToCurrentTrainer(s))
        );
        const latestSess = roomSessions[roomSessions.length - 1] || appState.activeSession;
        data = {
          status: latestSess ? 'ok' : 'empty',
          session: latestSess,
          responses: legacyAll.responses || []
        };
      }
    }
    if (data && data.status === 'ok') {
      if (Array.isArray(data.responses) && appState.activeSession && !clearedSet.has(appState.activeSession.id)) {
        mergeRemoteSessionResponsesIntoState(data.responses, appState.activeSession.id, clearedSet);
      }
      saveAppState(false);
      if (!isStudentViewOpen && document.getElementById('view-live')?.classList.contains('active')) {
        renderLiveResultsTable();
      }
      syncStudentTeacherPacedIfActive();
      if (notify) showToast('✅ ซิงค์รายชื่อผู้เข้าสอบและผลคะแนนสดเรียบร้อยแล้ว!');
    }
  } finally {
    livePollInFlight = false;
  }
}

async function syncAllToGoogleSheets() {
  showToast('☁️ กำลังบันทึกทุกชุดข้อสอบและห้องสอบขึ้น Supabase และสั่ง Apps Script ซิงก์เข้า Google Sheets...');
  if (isSupabaseConfigured()) {
    for (const rm of (appState.rooms || [])) {
      await saveRoomToSupabase(rm);
    }
    for (const quiz of (appState.quizzes || [])) {
      if (canCurrentTrainerAutoSyncQuiz(quiz)) {
        await ensureQuizSyncedToCloud(quiz, { force: true });
      }
    }
    if (appState.activeSession) {
      await startSessionInSupabase(appState.activeSession);
    }
    const activeQuiz = appState.quizzes.find(q => q.id === appState.activeSession?.quizId) || appState.quizzes[0];
    for (const r of (appState.responses || [])) {
      if (activeQuiz) await syncStudentResponseToGoogleSheet(r, activeQuiz);
    }
    if (appSettings.gasWebAppUrl) {
      await triggerAppsScriptSyncFromSupabase(true, { include_reports: true, force_all: true });
    } else {
      showToast('⚡ บันทึกข้อมูลทั้งหมดขึ้น Supabase เรียบร้อยแล้ว!');
    }
    return;
  }

  if (!appSettings.gasWebAppUrl) {
    openModal('settingsModal');
    return showToast('กรุณาตั้งค่า Google Apps Script Web App URL ก่อนซิงค์ขึ้นคลาวด์');
  }
  if (Array.isArray(appState.rooms) && appState.rooms.length > 0) {
    await callGoogleScript({ action: 'saveRooms', rooms: appState.rooms });
  }
  for (const quiz of appState.quizzes) {
    if (canCurrentTrainerAutoSyncQuiz(quiz)) {
      await ensureQuizSyncedToCloud(quiz, { force: true });
    }
  }
  if (appState.activeSession) {
    await callGoogleScript({ action: 'startSession', session: appState.activeSession });
  }
  const activeQuiz = appState.quizzes.find(q => q.id === appState.activeSession?.quizId) || appState.quizzes[0];
  for (const r of appState.responses) {
    if (activeQuiz) await syncStudentResponseToGoogleSheet(r, activeQuiz);
  }
  showToast('✅ บันทึกทุกชุดข้อสอบ ห้องสอบ และคะแนนลง Google Sheets เรียบร้อยแล้ว!');
}

// ================= REPORTS LIST, REPORT DETAIL (IMAGE 3) & EXPORT RESULTS =================
function formatSocrativeReportDate(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }) + ' at ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function formatPdfShortDate(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function getAllReportsList() {
  const list = getVisibleReports().slice();
  // หากมี activeSession ที่ยังไม่ได้กด Finish แสดงเป็นรายการ Live ชั่วคราวด้านบนด้วย (เฉพาะของผู้สอนคนนี้หรือ Admin)
  const session = appState.activeSession;
  if (session && session.status !== 'cleared' && isSessionVisibleToCurrentTrainer(session) && !list.some(r => r.sessionId === session.id)) {
    const quiz = appState.quizzes.find(q => q.id === session.quizId);
    if (quiz) {
      const resps = getResponsesForSession(session);
      const avg = resps.length > 0 ? Math.round(resps.reduce((s, r) => s + Number(r.percent || 0), 0) / resps.length) : 0;
      list.unshift({
        id: 'LIVE_' + session.id,
        isLiveDraft: true,
        sessionId: session.id,
        roomCode: String(session.roomCode || appSettings.roomCode).toUpperCase(),
        quizId: quiz.id,
        quizTitle: quiz.title,
        quizSubject: quiz.subject || 'ทั่วไป',
        createdBy: session.trainerUsername || quiz.createdBy || '',
        deliveryMethod: session.settings?.deliveryMethod || 'instant_feedback',
        settings: session.settings || {},
        startedAt: session.startedAt,
        finishedAt: new Date().toISOString(),
        passRateThreshold: quiz.passPercent !== undefined ? Number(quiz.passPercent) : 80,
        questions: quiz.questions || [],
        responses: resps,
        avgPercent: avg
      });
    }
  }
  return list;
}

function getReportById(reportId) {
  return getAllReportsList().find(r => r.id === reportId) || getAllReportsList()[0] || null;
}

function showReportsListView() {
  currentReportDetailId = null;
  const listView = document.getElementById('reportsListView');
  const detailView = document.getElementById('reportDetailView');
  if (listView) listView.style.display = 'block';
  if (detailView) detailView.style.display = 'none';
  renderReportsList();
}

function renderReportsList() {
  const container = document.getElementById('reportsListContainer');
  if (!container) return;

  // หากกำลังเปิดหน้ารายละเอียด Report อยู่ ให้รีเฟรชรายละเอียดแทน
  if (currentReportDetailId) {
    const detailView = document.getElementById('reportDetailView');
    if (detailView && detailView.style.display !== 'none') {
      openReportDetail(currentReportDetailId);
    }
  }

  const reports = getAllReportsList();
  if (reports.length === 0) {
    container.innerHTML = `
      <div style="padding:48px 24px;text-align:center;color:#64748b;">
        <div style="font-size:2.2rem;margin-bottom:10px;">📊</div>
        <div style="font-weight:700;font-size:1.05rem;color:#1e293b;margin-bottom:4px;">ยังไม่มีรายงานผลสอบ</div>
        <div style="font-size:0.86rem;">เมื่อผู้เข้าสอบส่งคำตอบและผู้ดูแลกด <b>Finish Activity</b> รายงานจะมาแสดงที่นี่อัตโนมัติ</div>
      </div>
    `;
    return;
  }

  container.innerHTML = reports.map(rp => {
    const stuCount = (rp.responses || []).length;
    const qCount = (rp.questions || []).length;
    const dateLabel = formatSocrativeReportDate(rp.finishedAt);
    return `
      <div class="quiz-row" style="cursor:pointer;" onclick="openReportDetail('${escapeHtml(rp.id)}')">
        <div class="quiz-info-main">
          <div class="quiz-doc-icon" style="background:${rp.isLiveDraft ? '#dcfce7' : '#e0f2fe'};color:${rp.isLiveDraft ? '#166534' : '#0369a1'};">📊</div>
          <div>
            <div class="quiz-name">
              ${escapeHtml(rp.quizTitle)}
              ${rp.isLiveDraft
                ? '<span class="soc-code-pill" style="background:#dcfce7;color:#166534;font-size:0.72rem;margin-left:6px;">● LIVE</span>'
                : '<span class="soc-code-pill" style="background:#f1f5f9;color:#475569;font-size:0.72rem;margin-left:6px;">FINISHED</span>'}
            </div>
            <div class="quiz-meta">
              <span>ห้อง: <b>${escapeHtml(rp.roomCode)}</b></span>
              <span>•</span>
              <span>${stuCount} คน</span>
              <span>•</span>
              <span>${qCount} ข้อ</span>
              <span>•</span>
              <span>เฉลี่ย ${rp.avgPercent || 0}%</span>
              <span>•</span>
              <span>${escapeHtml(dateLabel)}</span>
            </div>
          </div>
        </div>
        <div class="quiz-row-actions" onclick="event.stopPropagation()">
          <button class="btn-outline" style="padding:7px 12px;font-size:0.82rem;" onclick="openReportDetail('${escapeHtml(rp.id)}')">
            📄 ดูรายงาน (View Report)
          </button>
          <button class="btn-report-cyan" style="padding:7px 14px;font-size:0.82rem;" onclick="openReportDetail('${escapeHtml(rp.id)}'); openExportResultsModal();">
            ⬇ Export Results
          </button>
          <button class="btn-outline" style="padding:7px 10px;font-size:0.82rem;color:#dc2626;border-color:#fca5a5;" onclick="deleteReportById('${escapeHtml(rp.id)}')" title="ลบรายงานนี้ออกจากหน้า Reports">
            🗑 ลบ
          </button>
        </div>
      </div>
    `;
  }).join('');
}

async function deleteReportById(reportId) {
  const report = getAllReportsList().find(r => r.id === reportId);
  if (!report) return;

  if (report.isLiveDraft) {
    if (!confirm(`รายงาน "${report.quizTitle}" กำลังเปิดสอบอยู่ (LIVE) ต้องการจบและลบออกจากหน้า Reports ใช่หรือไม่?`)) return;
    clearLiveResultsAfterExport(report.sessionId);
    renderReportsList();
    showToast('🗑 ล้างรายการรอบสอบปัจจุบันเรียบร้อยแล้ว');
    return;
  }

  if (!confirm(`ต้องการลบรายงานผลสอบ "${report.quizTitle}" (ห้อง: ${report.roomCode}) ออกจากหน้า Reports ใช่หรือไม่?`)) return;

  appState.reports = (appState.reports || []).filter(r => r.id !== report.id);
  if (currentReportDetailId === report.id) {
    showReportsListView();
  }
  saveAppState();
  renderReportsList();

  if (isSupabaseConfigured()) {
    deleteReportFromSupabase(report.id);
  }
  if (appSettings.gasWebAppUrl) {
    await callGoogleScript({
      action: 'deleteReport',
      report_id: report.id,
      session_id: report.sessionId || ''
    });
  }
  showToast(`🗑 ลบรายงาน "${report.quizTitle}" เรียบร้อยแล้ว`);
}

function deleteCurrentReportFromDetail() {
  if (!currentReportDetailId) return;
  deleteReportById(currentReportDetailId);
}

function openReportDetail(reportId) {
  const report = getReportById(reportId);
  if (!report) return showReportsListView();

  currentReportDetailId = report.id;
  document.getElementById('reportsListView').style.display = 'none';
  document.getElementById('reportDetailView').style.display = 'block';

  document.getElementById('reportDetailTitle').textContent = String(report.quizTitle || 'EXAM REPORT').toUpperCase();
  document.getElementById('reportDetailDate').textContent = formatSocrativeReportDate(report.finishedAt);
  const infoIcon = document.getElementById('reportDetailRoomInfo');
  if (infoIcon) {
    infoIcon.title = `ห้องสอบ: ${report.roomCode} | จำนวนข้อสอบ: ${(report.questions || []).length} ข้อ | รูปแบบ: ${getDeliveryMethodLabel(report.deliveryMethod)}`;
  }

  const resps = sortStudentResponsesAsc(report.responses || []);
  report.responses = resps;
  const bestByEmp = new Map();
  resps.forEach(r => {
    const k = getResponseEmployeeKey(r);
    if (!bestByEmp.has(k) || Number(r.percent || 0) >= Number(bestByEmp.get(k).percent || 0)) {
      bestByEmp.set(k, r);
    }
  });
  const uniqueResps = Array.from(bestByEmp.values());
  const stuCount = uniqueResps.length;
  const totalAttemptsCount = resps.length;
  document.getElementById('reportStatStudents').textContent = totalAttemptsCount > stuCount
    ? `${stuCount} คน (${totalAttemptsCount} รอบ)`
    : `${stuCount} ${stuCount === 1 ? 'student' : 'students'}`;
  document.getElementById('reportStatRoomLabel').textContent = `Room: ${report.roomCode}`;

  const avg = stuCount > 0 ? Math.round(uniqueResps.reduce((s, r) => s + Number(r.percent || 0), 0) / stuCount) : 0;
  document.getElementById('reportStatAvgScore').textContent = `${avg}%`;

  const threshold = Number(report.passRateThreshold || 80);
  const passedCount = uniqueResps.filter(r => Number(r.percent || 0) >= threshold).length;
  const passPct = stuCount > 0 ? Math.round((passedCount / stuCount) * 100) : 0;
  document.getElementById('reportStatPassValue').textContent = stuCount > 0 ? `${passPct}% Passed (${passedCount}/${stuCount})` : 'Pass Rate';
  document.getElementById('reportPassRateLink').textContent = `เกณฑ์ผ่าน ≥ ${threshold}% (Set)`;

  switchReportSubTab('overview');
  renderReportDetailMatrix();
  renderReportMonitoringTable();
}

function switchReportSubTab(tab) {
  document.getElementById('reportSubTab-overview')?.classList.toggle('active', tab === 'overview');
  document.getElementById('reportSubTab-monitoring')?.classList.toggle('active', tab === 'monitoring');
  const ov = document.getElementById('reportOverviewPanel');
  const mn = document.getElementById('reportMonitoringPanel');
  if (ov) ov.style.display = tab === 'overview' ? 'block' : 'none';
  if (mn) mn.style.display = tab === 'monitoring' ? 'block' : 'none';
}

function setReportPassRate() {
  const report = getReportById(currentReportDetailId);
  if (!report) return;
  const val = prompt('กำหนดเกณฑ์คะแนนผ่าน (%) เช่น 70 หรือ 80:', String(report.passRateThreshold || 80));
  if (val === null) return;
  const num = Math.min(100, Math.max(0, Number(val) || 80));
  report.passRateThreshold = num;
  const savedIdx = (appState.reports || []).findIndex(r => r.id === report.id);
  if (savedIdx !== -1) {
    appState.reports[savedIdx].passRateThreshold = num;
    saveAppState(false);
  }
  openReportDetail(report.id);
}

function renderReportDetailMatrix() {
  const report = getReportById(currentReportDetailId);
  if (!report) return;
  const showNames = document.getElementById('reportToggleShowNames')?.checked ?? true;
  const showResponses = document.getElementById('reportToggleShowResponses')?.checked ?? true;
  const showResults = document.getElementById('reportToggleShowResults')?.checked ?? true;

  renderMatrixIntoElements(
    document.getElementById('reportTableHead'),
    document.getElementById('reportTableBody'),
    report.questions || [],
    report.responses || [],
    {
      showNames,
      showResponses,
      showResults,
      showMonitoringBadge: true,
      contextType: 'report',
      passCriteria: Number(report.passRateThreshold ?? 80)
    }
  );
}

function renderReportMonitoringTable() {
  const wrap = document.getElementById('reportMonitoringTableWrap');
  const report = getReportById(currentReportDetailId);
  if (!wrap || !report) return;
  const resps = sortStudentResponsesAsc(report.responses || []);
  if (resps.length === 0) {
    wrap.innerHTML = `<div style="color:#64748b;font-size:0.88rem;">ยังไม่มีข้อมูลผู้เข้าสอบในรอบนี้</div>`;
    return;
  }
  wrap.innerHTML = `
    <table style="width:100%;border-collapse:collapse;font-size:0.88rem;">
      <thead>
        <tr style="background:#f8fafc;border-bottom:2px solid #e2e8f0;text-align:left;">
          <th style="padding:10px;">ผู้เข้าสอบ (Student Name)</th>
          <th style="padding:10px;">คะแนน</th>
          <th style="padding:10px;">จำนวนครั้งที่สลับหน้าจอ</th>
          <th style="padding:10px;">รายละเอียดเหตุการณ์</th>
        </tr>
      </thead>
      <tbody>
        ${resps.map(r => {
          const sw = Number(r.tabSwitches || 0);
          const logs = Array.isArray(r.monitoringLog) && r.monitoringLog.length > 0 ? r.monitoringLog.join(', ') : 'ปกติ (ไม่พบการสลับหน้าจอ)';
          return `
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="padding:10px;font-weight:600;">${escapeHtml(r.studentName)}</td>
              <td style="padding:10px;">${r.percent || 0}% (${r.score || 0}/${(report.questions || []).length})</td>
              <td style="padding:10px;">
                <span class="soc-code-pill" style="background:${sw > 0 ? '#fee2e2' : '#dcfce7'};color:${sw > 0 ? '#b91c1c' : '#166534'};">
                  ${sw} ครั้ง
                </span>
              </td>
              <td style="padding:10px;color:#475569;font-size:0.82rem;">${escapeHtml(logs)}</td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
}

// ================= EXPORT RESULTS MODAL (IMAGE 3 POPUP) =================
function openExportResultsModal() {
  const report = getReportById(currentReportDetailId);
  if (!report) return showToast('ไม่พบข้อมูลรายงานที่จะส่งออก');

  // เติมรายชื่อผู้เข้าสอบในแท็บ Individual Student PDFs (เรียงตามรหัสพนักงานน้อย -> มาก)
  const listEl = document.getElementById('exportPdfStudentList');
  if (listEl) {
    const resps = sortStudentResponsesAsc(report.responses || []);
    report.responses = resps;
    if (resps.length === 0) {
      listEl.innerHTML = `<div style="padding:10px;color:#64748b;text-align:center;font-size:0.84rem;">ยังไม่มีผู้เข้าสอบในรายงานนี้</div>`;
    } else {
      listEl.innerHTML = resps.map((r, idx) => `
        <label class="export-student-check-row" style="cursor:pointer;">
          <span style="display:flex;align-items:center;gap:8px;">
            <input type="checkbox" class="export-student-chk" value="${idx}" checked />
            <span style="font-weight:600;color:#1e293b;">${escapeHtml(r.studentName)}</span>
          </span>
          <span style="font-size:0.8rem;font-weight:700;color:#0284c7;">${r.percent || 0}% (${r.score || 0}/${(report.questions || []).length})</span>
        </label>
      `).join('');
    }
    const selAll = document.getElementById('exportPdfSelectAll');
    if (selAll) selAll.checked = true;
  }

  switchExportTab('excel');
  openModal('exportResultsModal');
}

function toggleSelectAllExportStudents(checked) {
  document.querySelectorAll('.export-student-chk').forEach(chk => {
    chk.checked = checked;
  });
}

function switchExportTab(tabKey) {
  activeExportTab = tabKey;
  ['excel', 'individual-pdf', 'summary-pdf', 'answer-key'].forEach(k => {
    document.getElementById('exportNav-' + k)?.classList.toggle('active', k === tabKey);
    const panel = document.getElementById('exportPanel-' + k);
    if (panel) panel.style.display = k === tabKey ? 'flex' : 'none';
  });
}

function getOptionFullText(question, rawAnswer) {
  if (!question || rawAnswer === undefined || rawAnswer === null || rawAnswer === '') return '-';
  const ansStr = String(rawAnswer).trim();
  if (question.type === 'MC' && Array.isArray(question.options)) {
    const code = ansStr.toUpperCase().charCodeAt(0);
    const idx = (code >= 65 && code <= 90) ? (code - 65) : -1;
    if (idx !== -1 && question.options[idx]) {
      return String(question.options[idx]);
    }
  }
  return ansStr;
}

/**
 * สร้าง Workbook Excel ที่เก็บหัวข้อคำถามครบทุกตัวอักษร + เฉลย + ผลสอบรายข้อทุกคน + ชีตสรุปคำถาม
 */
function buildCompleteResultsExcelWorkbook(report, includeMcContent = true) {
  const questions = report.questions || [];
  const responses = sortStudentResponsesAsc(report.responses || []);
  const totalQ = questions.length;
  const avgPct = responses.length > 0
    ? Math.round(responses.reduce((s, r) => s + Number(r.percent || 0), 0) / responses.length)
    : 0;

  const passCriteria = Number(report.passRateThreshold !== undefined ? report.passRateThreshold : 80);

  // Sheet 1: Results (หัวข้อข้อสอบครบทุกตัวอักษรในหัวคอลัมน์ + ช่องคะแนนสอบแรก & คะแนนที่สอบผ่าน)
  const aoa = [];
  aoa.push([report.quizTitle || 'Hana Exam Online Report']);
  aoa.push([
    `Room: ${report.roomCode || '-'}`,
    `Date: ${formatSocrativeReportDate(report.finishedAt)}`,
    `Students: ${responses.length}`,
    `Class Average: ${avgPct}%`,
    `เกณฑ์สอบผ่าน: ${passCriteria}%`
  ]);
  aoa.push([]);

  // ยุบให้ 1 พนักงานมี 1 แถวเดียว (ไม่ซ้ำชื่อ) และหาจำนวนครั้งที่สอบซ้ำสูงสุดเพื่อแทรกคอลัมน์ ครั้งที่ 2 (%), ครั้งที่ 3 (%) ถัดจาก คะแนนสอบแรกคิดเป็น %
  const dedupMap = new Map();
  responses.forEach(r => {
    if (!r) return;
    const empMatch = String(r.studentName || '').trim().match(/^0*(\d+)/) || String(r.studentId || '').trim().match(/(\d+)/);
    const key = empMatch ? ('EMP:' + empMatch[1]) : ('NAME:' + String(r.studentName || '').trim().toLowerCase());
    if (!dedupMap.has(key)) {
      const initFirst = r.firstAttemptPercent !== undefined && r.firstAttemptPercent !== '' ? Number(r.firstAttemptPercent) : Number(r.percent || 0);
      const scores = Array.isArray(r.attemptScores) && r.attemptScores.length > 0 ? r.attemptScores.slice() : [initFirst];
      if (scores.length === 1 && Number(r.percent || 0) !== initFirst && (Number(r.attemptCount || 1) > 1)) {
        scores.push(Number(r.percent || 0));
      }
      dedupMap.set(key, Object.assign({}, r, { _mergedAttempts: scores }));
    } else {
      const prev = dedupMap.get(key);
      const curPct = Number(r.percent || 0);
      const alreadyPassed = prev._mergedAttempts.some(s => Number(s) >= passCriteria);
      if (!alreadyPassed && curPct !== prev._mergedAttempts[prev._mergedAttempts.length - 1]) {
        prev._mergedAttempts.push(curPct);
      }
      if (Array.isArray(r.attemptScores) && r.attemptScores.length > prev._mergedAttempts.length) {
        prev._mergedAttempts = r.attemptScores.slice();
      }
      if (curPct >= passCriteria || !alreadyPassed) {
        const keepAttempts = prev._mergedAttempts;
        Object.assign(prev, r, { _mergedAttempts: keepAttempts });
      }
    }
  });
  const uniqueResponses = Array.from(dedupMap.values());
  let maxAttemptsInReport = 1;
  uniqueResponses.forEach(r => {
    if (r._mergedAttempts && r._mergedAttempts.length > maxAttemptsInReport) {
      maxAttemptsInReport = r._mergedAttempts.length;
    }
  });
  const extraRetryHeaders = [];
  for (let k = 2; k <= maxAttemptsInReport; k++) {
    extraRetryHeaders.push(`ครั้งที่ ${k} (%)`);
  }

  // Row 4: Full untruncated headers
  const headerRow = [
    'ลำดับ (No.)',
    'ชื่อ-นามสกุล (Student Name)',
    'ห้องสอบ (Room)',
    'คะแนนที่ได้ (Score)',
    'คิดเป็น % (Score %)',
    'เกณฑ์ผ่าน (%)',
    'คะแนนสอบแรกคิดเป็น %',
    ...extraRetryHeaders,
    'คะแนนที่สอบผ่านคิดเป็น %',
    'ผลการประเมิน',
    ...questions.map((q, idx) => `${idx + 1}. ${String(q.text || '')}`)
  ];
  aoa.push(headerRow);

  // Row 5: Correct Answer Key row
  const keyRow = [
    '',
    'เฉลยที่ถูกต้อง (Correct Answer)',
    '',
    `${totalQ}/${totalQ}`,
    '100%',
    `${passCriteria}%`,
    '100%',
    ...extraRetryHeaders.map(() => '-'),
    '100%',
    'ผ่าน (PASS)',
    ...questions.map(q => includeMcContent ? getOptionFullText(q, q.correctAnswer) : String(q.correctAnswer || ''))
  ];
  aoa.push(keyRow);

  // Student Rows (1 พนักงาน = 1 แถวเดียว)
  uniqueResponses.forEach((r, idx) => {
    const pct = Number(r.percent || 0);
    const attList = Array.isArray(r._mergedAttempts) && r._mergedAttempts.length > 0 ? r._mergedAttempts : [pct];
    const firstPct = attList[0] !== undefined ? Number(attList[0]) : pct;
    const passedHit = attList.find(s => Number(s) >= passCriteria);
    const isPassed = passedHit !== undefined || pct >= passCriteria || (r.passedPercent !== '' && r.passedPercent !== undefined && r.passedPercent !== 'ยังไม่ผ่าน');
    const passedLabel = passedHit !== undefined
      ? `${passedHit}%`
      : (pct >= passCriteria ? `${pct}%` : (r.passedPercent !== '' && r.passedPercent !== undefined && r.passedPercent !== 'ยังไม่ผ่าน' ? `${r.passedPercent}%` : 'ยังไม่ผ่าน'));
    const extraRetryCells = [];
    for (let k = 2; k <= maxAttemptsInReport; k++) {
      extraRetryCells.push(attList[k - 1] !== undefined ? `${attList[k - 1]}%` : '-');
    }

    const stuRow = [
      idx + 1,
      r.studentName || '-',
      r.roomCode || report.roomCode || '-',
      `${r.score || 0}/${totalQ}`,
      `${pct}%`,
      `${passCriteria}%`,
      `${firstPct}%`,
      ...extraRetryCells,
      passedLabel,
      isPassed ? 'ผ่าน (PASS)' : 'ไม่ผ่าน (FAIL)',
      ...questions.map((q, qIdx) => {
        const ans = r.answers?.[qIdx];
        if (!ans || ans.value === undefined || ans.value === '') return '-';
        const displayVal = includeMcContent ? getOptionFullText(q, ans.value) : String(ans.value);
        return `${ans.isCorrect ? '✓' : '✕'} ${displayVal}`;
      })
    ];
    aoa.push(stuRow);
  });

  // Class Total Row
  const passedTotalCount = uniqueResponses.filter(r => {
    const attList = Array.isArray(r._mergedAttempts) ? r._mergedAttempts : [Number(r.percent || 0)];
    return attList.some(s => Number(s) >= passCriteria) || Number(r.percent || 0) >= passCriteria;
  }).length;
  const totalRow = [
    '',
    'Class Total',
    `${uniqueResponses.length} students`,
    uniqueResponses.length > 0 ? `${(uniqueResponses.reduce((s, r) => s + Number(r.score || 0), 0) / uniqueResponses.length).toFixed(1)}/${totalQ}` : `0/${totalQ}`,
    `${avgPct}%`,
    `${passCriteria}%`,
    '',
    ...extraRetryHeaders.map(() => ''),
    uniqueResponses.length > 0 ? `ผ่าน ${passedTotalCount}/${uniqueResponses.length} คน` : '-',
    uniqueResponses.length > 0 ? `${Math.round((passedTotalCount / uniqueResponses.length) * 100)}%` : '0%',
    ...questions.map((q, qIdx) => {
      if (uniqueResponses.length === 0) return '0%';
      const cCount = uniqueResponses.filter(r => r.answers?.[qIdx]?.isCorrect).length;
      return `${Math.round((cCount / uniqueResponses.length) * 100)}%`;
    })
  ];
  aoa.push(totalRow);

  const wsResults = XLSX.utils.aoa_to_sheet(aoa);
  wsResults['!cols'] = [
    { wch: 10 },
    { wch: 28 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 22 },
    ...extraRetryHeaders.map(() => ({ wch: 16 })),
    { wch: 24 },
    { wch: 16 },
    ...questions.map(q => ({ wch: Math.min(60, Math.max(24, String(q.text || '').length * 0.7)) }))
  ];

  // Sheet 2: Question_Summary (รายละเอียดหัวข้อข้อสอบครบทุกตัวอักษรแบบอ่านง่ายในแนวตั้ง)
  const qRows = questions.map((q, idx) => {
    const correctCnt = responses.filter(r => r.answers?.[idx]?.isCorrect).length;
    const wrongCnt = responses.filter(r => r.answers?.[idx] && !r.answers[idx].isCorrect).length;
    const pct = responses.length > 0 ? Math.round((correctCnt / responses.length) * 100) : 0;
    return {
      'ข้อที่': idx + 1,
      'ประเภท (Type)': q.type || 'TF',
      'หัวข้อคำถาม (Full Question Text)': String(q.text || ''),
      'ตัวเลือกทั้งหมด (Options)': Array.isArray(q.options) ? q.options.join(' | ') : '',
      'เฉลยที่ถูกต้อง (Correct Answer)': getOptionFullText(q, q.correctAnswer),
      'ตอบถูก (คน)': correctCnt,
      'ตอบผิด (คน)': wrongCnt,
      'อัตราตอบถูก (%)': `${pct}%`,
      'รูปภาพประกอบ (Image URL)': q.imageUrl && !String(q.imageUrl).startsWith('data:') ? q.imageUrl : (q.imageUrl ? 'Embedded Image' : '')
    };
  });
  const wsSummary = XLSX.utils.json_to_sheet(qRows);
  wsSummary['!cols'] = [
    { wch: 8 },
    { wch: 12 },
    { wch: 68 },
    { wch: 36 },
    { wch: 24 },
    { wch: 12 },
    { wch: 12 },
    { wch: 15 },
    { wch: 36 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsResults, 'Results');
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Question_Summary');
  return wb;
}

// ================= INDIVIDUAL STUDENT PDF GENERATOR (EXACT SOCRATIVE LAYOUT MATCH) =================
async function resolveImageToCorsSafeDataUrl(url) {
  if (!url) return '';
  const str = String(url).trim();
  if (str.startsWith('data:image/')) return str;
  if (localImageDataUrlCache[str]) return localImageDataUrlCache[str];

  const fileId = extractDriveFileId(str);
  if (fileId && localImageDataUrlCache[fileId]) return localImageDataUrlCache[fileId];

  // ดึงผ่าน Apps Script getImageBase64 เพื่อไม่ติดปัญหา CORS ของ canvas
  if (fileId && appSettings.gasWebAppUrl) {
    try {
      const res = await callGoogleScript({ action: 'getImageBase64', file_id: fileId });
      if (res && res.status === 'ok' && res.dataUrl) {
        localImageDataUrlCache[str] = res.dataUrl;
        localImageDataUrlCache[fileId] = res.dataUrl;
        return res.dataUrl;
      }
    } catch (e) {}
  }

  // Fallback: fetch with CORS -> FileReader
  try {
    const fetchUrl = getDisplayImageUrl(str);
    const resp = await fetch(fetchUrl, { mode: 'cors' });
    if (resp.ok) {
      const blob = await resp.blob();
      const dataUrl = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => resolve('');
        fr.readAsDataURL(blob);
      });
      if (dataUrl) {
        localImageDataUrlCache[str] = dataUrl;
        return dataUrl;
      }
    }
  } catch (e) {}

  return getDisplayImageUrl(str);
}

async function resolveAllQuestionImagesForPdf(questions, includeImages = true) {
  const map = {};
  if (!includeImages) return map;
  for (let i = 0; i < questions.length; i++) {
    if (questions[i]?.imageUrl) {
      map[i] = await resolveImageToCorsSafeDataUrl(questions[i].imageUrl);
    }
  }
  return map;
}

function buildSocrativeStylePdfHeaderHtml(titleText, rightTopLines, scoreDisplayText) {
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:22px;">
      <!-- Top Left Official HANA Logo (Crisp Vector SVG for CORS-safe PDF) -->
      <div style="display:flex;align-items:center;gap:12px;">
        <svg width="152" height="46" viewBox="0 0 215 62" xmlns="http://www.w3.org/2000/svg">
          <g fill="#1ea3dc">
            <rect x="26" y="2" width="3.6" height="23"/><rect x="32" y="2" width="3.6" height="23"/>
            <rect x="38" y="10" width="3.6" height="15"/><rect x="44" y="10" width="3.6" height="15"/>
            <rect x="2" y="26" width="23" height="3.6"/><rect x="2" y="32" width="23" height="3.6"/>
            <rect x="10" y="20" width="15" height="3.6"/><rect x="10" y="38" width="15" height="3.6"/>
            <rect x="38" y="20" width="20" height="3.6"/><rect x="38" y="26" width="20" height="3.6"/>
            <rect x="38" y="32" width="14" height="3.6"/><rect x="38" y="38" width="14" height="3.6"/>
            <rect x="26" y="38" width="3.6" height="20"/><rect x="32" y="38" width="3.6" height="20"/>
            <rect x="20" y="38" width="3.6" height="14"/><rect x="38" y="38" width="3.6" height="14"/>
          </g>
          <text x="68" y="46" font-family="Georgia, 'Times New Roman', serif" font-size="38" font-weight="700" fill="#2b2b2b" letter-spacing="2">HANA</text>
        </svg>
        <div style="border-left:1.5px solid #cbd5e1;padding-left:10px;">
          <div style="font-size:13px;font-weight:800;color:#1e3a8a;line-height:1.1;">EXAM ONLINE</div>
          <div style="font-size:9px;font-weight:700;color:#64748b;letter-spacing:0.8px;margin-top:2px;">SMART ASSESSMENT</div>
        </div>
      </div>

      <!-- Top Right Student Name / Room / Date -->
      <div style="text-align:right;font-size:13px;line-height:1.5;color:#111827;font-weight:500;">
        ${rightTopLines.map(line => `<div>${escapeHtml(line)}</div>`).join('')}
      </div>
    </div>

    <!-- Quiz Title + Score Row -->
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding-bottom:14px;border-bottom:1.5px solid #e5e7eb;margin-bottom:22px;">
      <div style="font-size:22px;font-weight:700;color:#000000;line-height:1.25;">
        ${escapeHtml(titleText)}
      </div>
      <div style="font-size:22px;font-weight:400;color:#111827;white-space:nowrap;">
        ${escapeHtml(scoreDisplayText)}
      </div>
    </div>
  `;
}

function buildSingleQuestionPdfBlockHtml(q, qIdx, studentAnsObj, imgSrc, options = {}) {
  const { showCorrect = true, isAnswerKeyMode = false } = options;
  const pts = Number(q.points || 1);
  const isCorrect = isAnswerKeyMode ? true : Boolean(studentAnsObj?.isCorrect);
  const studentVal = studentAnsObj?.value !== undefined ? String(studentAnsObj.value) : '';

  const statusIconHtml = isCorrect
    ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#43b581" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`
    : `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;

  const earnedPts = isCorrect ? pts : 0;
  const pointText = isAnswerKeyMode ? `${pts} POINT` : `${earnedPts}/${pts} POINT`;

  let choicesHtml = '';
  if (q.type === 'TF') {
    const tfOpts = [
      { letter: 'T', value: 'True', label: 'True' },
      { letter: 'F', value: 'False', label: 'False' }
    ];
    choicesHtml = tfOpts.map(opt => {
      const isExpected = String(q.correctAnswer || '').toLowerCase() === opt.value.toLowerCase();
      const isSelected = isAnswerKeyMode ? isExpected : (studentVal.toLowerCase() === opt.value.toLowerCase());
      let bg = '#e5e7eb';
      let fg = '#1f2937';
      let extraTag = '';
      if (isSelected && isExpected) {
        bg = '#4db668';
        fg = '#ffffff';
      } else if (isSelected && !isExpected) {
        bg = '#ef4444';
        fg = '#ffffff';
      } else if (!isSelected && isExpected && showCorrect && !isAnswerKeyMode) {
        bg = '#dcfce7';
        fg = '#166534';
        extraTag = ' <span style="font-size:11px;color:#16a34a;font-weight:700;">(เฉลยที่ถูกต้อง)</span>';
      }
      return `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:7px;">
          <span style="width:22px;height:22px;border-radius:50%;background:${bg};color:${fg};display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;">${opt.letter}</span>
          <span style="font-size:13.5px;color:#111827;">${opt.label}${extraTag}</span>
        </div>
      `;
    }).join('');
  } else if (q.type === 'MC') {
    const optImgs = Array.isArray(q.optionImages) ? q.optionImages : [];
    choicesHtml = (q.options || []).map((optText, oIdx) => {
      const letter = getChoiceLetter(oIdx);
      const cleanLabel = stripChoicePrefix(optText);
      const optImgSrc = optImgs[oIdx] ? getDisplayImageUrl(optImgs[oIdx]) : '';
      const isExpected = String(q.correctAnswer || '').toUpperCase().charAt(0) === letter;
      const isSelected = isAnswerKeyMode ? isExpected : (studentVal.toUpperCase().charAt(0) === letter);
      let bg = '#e5e7eb';
      let fg = '#1f2937';
      let extraTag = '';
      if (isSelected && isExpected) {
        bg = '#4db668';
        fg = '#ffffff';
      } else if (isSelected && !isExpected) {
        bg = '#ef4444';
        fg = '#ffffff';
      } else if (!isSelected && isExpected && showCorrect && !isAnswerKeyMode) {
        bg = '#dcfce7';
        fg = '#166534';
        extraTag = ' <span style="font-size:11px;color:#16a34a;font-weight:700;">(เฉลยที่ถูกต้อง)</span>';
      }
      return `
        <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:7px;">
          <span style="width:22px;height:22px;border-radius:50%;background:${bg};color:${fg};display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;margin-top:1px;">${letter}</span>
          <div>
            <span style="font-size:13.5px;color:#111827;line-height:1.45;">${escapeHtml(cleanLabel)}${extraTag}</span>
            ${optImgSrc ? `<div style="margin-top:4px;"><img src="${escapeHtml(optImgSrc)}" crossorigin="anonymous" style="max-width:90px;max-height:70px;object-fit:contain;border:1px solid #e5e7eb;border-radius:4px;" /></div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  } else {
    // Short Answer
    const ansBg = isCorrect ? '#dcfce7' : '#fee2e2';
    const ansColor = isCorrect ? '#166534' : '#991b1b';
    choicesHtml = `
      <div style="margin-top:4px;font-size:13px;">
        <div style="display:inline-block;padding:5px 12px;border-radius:6px;background:${ansBg};color:${ansColor};font-weight:600;">
          คำตอบ: ${escapeHtml(isAnswerKeyMode ? (q.correctAnswer || '-') : (studentVal || '(ไม่ได้ตอบ)'))}
        </div>
        ${(!isAnswerKeyMode && !isCorrect && showCorrect && q.correctAnswer)
          ? `<div style="margin-top:4px;font-size:12px;color:#16a34a;font-weight:600;">เฉลยที่ถูกต้อง: ${escapeHtml(q.correctAnswer)}</div>`
          : ''}
      </div>
    `;
  }

  const rightImgCol = imgSrc ? `
    <div style="width:205px;flex-shrink:0;display:flex;justify-content:flex-end;align-items:flex-start;">
      <img src="${escapeHtml(imgSrc)}" crossorigin="anonymous"
        style="max-width:205px;max-height:155px;object-fit:contain;border-radius:4px;" />
    </div>
  ` : '';

  return `
    <div class="pdf-q-block" style="display:flex;align-items:flex-start;gap:14px;padding:12px 0 18px;font-family:'Anuphan','Sarabun','Prompt','Inter',sans-serif;">
      <!-- Check / X indicator -->
      <div style="width:26px;flex-shrink:0;padding-top:2px;">
        ${statusIconHtml}
      </div>

      <!-- Question text + choices -->
      <div style="flex:1;min-width:0;">
        <div style="display:flex;align-items:flex-start;gap:8px;font-size:14.5px;color:#000000;line-height:1.5;margin-bottom:5px;">
          <span style="font-weight:700;flex-shrink:0;">${qIdx + 1}.</span>
          <span style="white-space:pre-line;">${escapeHtml(q.text || '')}</span>
        </div>
        <div style="padding-left:22px;">
          <div style="font-size:10.5px;font-weight:700;color:#374151;letter-spacing:0.4px;margin-bottom:10px;">
            ${pointText}
          </div>
          <div>
            ${choicesHtml}
          </div>
        </div>
      </div>

      <!-- Optional Right-Aligned Question Image -->
      ${rightImgCol}
    </div>
  `;
}

/**
 * แบ่งหน้าอัตโนมัติขนาด A4 (794 x 1123 px) ไม่ให้ข้อสอบข้อใดถูกตัดครึ่งหน้า แล้วเรนเดอร์เป็น PDF
 */
async function renderPaginatedHtmlBlocksToPdfBlob(headerHtml, blockHtmlList) {
  const stage = document.getElementById('pdfRenderStage');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const PAGE_W = 794;
  const PAGE_H = 1123;
  const PAD_X = 48;
  const PAD_Y = 44;
  const MAX_CONTENT_H = PAGE_H - PAD_Y * 2;

  const createPageContainer = (isFirstPage) => {
    const page = document.createElement('div');
    page.style.width = PAGE_W + 'px';
    page.style.minHeight = PAGE_H + 'px';
    page.style.height = PAGE_H + 'px';
    page.style.padding = `${PAD_Y}px ${PAD_X}px`;
    page.style.background = '#ffffff';
    page.style.boxSizing = 'border-box';
    page.style.fontFamily = "'Anuphan', 'Sarabun', 'Prompt', 'Inter', sans-serif";
    page.style.color = '#111827';
    page.style.overflow = 'hidden';
    if (isFirstPage && headerHtml) {
      const hdr = document.createElement('div');
      hdr.innerHTML = headerHtml;
      page.appendChild(hdr);
    }
    return page;
  };

  // สร้างหน้าและจัดเรียงแต่ละบล็อกลงหน้าอย่างแม่นยำตามความสูงจริงหลังรูปโหลด
  stage.innerHTML = '';
  const pages = [];
  let currentPage = createPageContainer(true);
  stage.appendChild(currentPage);
  pages.push(currentPage);

  // รอรูปทั้งหมดโหลดก่อนวัดความสูง
  const waitImages = async (el) => {
    const imgs = Array.from(el.querySelectorAll('img'));
    await Promise.all(imgs.map(img => {
      if (img.complete) return Promise.resolve();
      return new Promise(res => {
        img.onload = res;
        img.onerror = res;
        setTimeout(res, 3500);
      });
    }));
  };

  for (let i = 0; i < blockHtmlList.length; i++) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = blockHtmlList[i];
    currentPage.appendChild(wrapper);
    await waitImages(wrapper);

    // ตรวจสอบว่าเกินความสูงพื้นที่หน้า A4 หรือไม่ (ถ้ายาวเกินและไม่ใช่บล็อกแรกของหน้า ให้ขึ้นหน้าใหม่!)
    const usedHeight = Array.from(currentPage.children).reduce((sum, ch) => sum + ch.getBoundingClientRect().height, 0);
    if (usedHeight > MAX_CONTENT_H && currentPage.children.length > 1) {
      currentPage.removeChild(wrapper);
      currentPage = createPageContainer(false);
      stage.appendChild(currentPage);
      pages.push(currentPage);
      currentPage.appendChild(wrapper);
    }
  }

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const canvas = await html2canvas(pages[pIdx], {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: '#ffffff',
      width: PAGE_W,
      height: PAGE_H
    });
    const imgData = canvas.toDataURL('image/jpeg', 0.94);
    if (pIdx > 0) pdf.addPage();
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
  }

  stage.innerHTML = '';
  return pdf.output('blob');
}

async function generateIndividualStudentPdfBlob(report, studentResp, resolvedImgMap, options = {}) {
  const questions = report.questions || [];
  const totalQ = questions.length;
  const score = Number(studentResp.score || 0);
  const pct = Number(studentResp.percent || 0);

  const headerHtml = buildSocrativeStylePdfHeaderHtml(
    report.quizTitle || 'Exam Report',
    [
      studentResp.studentName || 'Examinee',
      report.roomCode || 'THANAT01',
      formatPdfShortDate(report.finishedAt)
    ],
    `${pct}% (${score}/${totalQ})`
  );

  const blocks = questions.map((q, idx) =>
    buildSingleQuestionPdfBlockHtml(q, idx, studentResp.answers?.[idx], resolvedImgMap[idx] || '', {
      showCorrect: options.showCorrect ?? true,
      isAnswerKeyMode: false
    })
  );

  return await renderPaginatedHtmlBlocksToPdfBlob(headerHtml, blocks);
}

async function generateResultsSummaryPdfBlob(report, showNames = true) {
  const questions = report.questions || [];
  const responses = sortStudentResponsesAsc(report.responses || []);
  const totalQ = questions.length;
  const avg = responses.length > 0
    ? Math.round(responses.reduce((s, r) => s + Number(r.percent || 0), 0) / responses.length)
    : 0;

  const headerHtml = buildSocrativeStylePdfHeaderHtml(
    `${report.quizTitle} — Results Summary`,
    [
      `Room: ${report.roomCode}`,
      `${responses.length} Students`,
      formatPdfShortDate(report.finishedAt)
    ],
    `Avg: ${avg}%`
  );

  const blocks = [];
  blocks.push(`
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:20px;">
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
        <div style="font-size:18px;font-weight:700;color:#1e3a8a;">${responses.length}</div>
        <div style="font-size:12px;color:#64748b;">Total Examinees</div>
      </div>
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
        <div style="font-size:18px;font-weight:700;color:#16a34a;">${avg}%</div>
        <div style="font-size:12px;color:#64748b;">Class Average</div>
      </div>
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
        <div style="font-size:18px;font-weight:700;color:#0284c7;">${totalQ} ข้อ</div>
        <div style="font-size:12px;color:#64748b;">Total Questions</div>
      </div>
    </div>
  `);

  responses.forEach((r, idx) => {
    const nm = showNames ? r.studentName : `Examinee #${idx + 1}`;
    const passThreshold = Number(report.passRateThreshold || 80);
    const passed = Number(r.percent || 0) >= passThreshold;
    blocks.push(`
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #e5e7eb;font-size:13.5px;">
        <div style="font-weight:600;color:#111827;">${idx + 1}. ${escapeHtml(nm)}</div>
        <div style="display:flex;align-items:center;gap:14px;">
          <span>${r.score || 0}/${totalQ} ข้อ</span>
          <span style="font-weight:700;color:${passed ? '#16a34a' : '#dc2626'};min-width:48px;text-align:right;">${r.percent || 0}%</span>
        </div>
      </div>
    `);
  });

  return await renderPaginatedHtmlBlocksToPdfBlob(headerHtml, blocks);
}

async function generateAnswerKeyPdfBlob(report, includeImages = true) {
  const questions = report.questions || [];
  const resolvedImgMap = await resolveAllQuestionImagesForPdf(questions, includeImages);

  const headerHtml = buildSocrativeStylePdfHeaderHtml(
    `${report.quizTitle} — Answer Key`,
    [
      'ANSWER KEY (เฉลยข้อสอบ)',
      report.roomCode || 'THANAT01',
      formatPdfShortDate(report.finishedAt)
    ],
    `${questions.length} Questions`
  );

  const blocks = questions.map((q, idx) =>
    buildSingleQuestionPdfBlockHtml(q, idx, null, resolvedImgMap[idx] || '', {
      showCorrect: true,
      isAnswerKeyMode: true
    })
  );

  return await renderPaginatedHtmlBlocksToPdfBlob(headerHtml, blocks);
}

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function sanitizeFileName(str) {
  return String(str || 'Report').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_').substring(0, 80);
}

async function handleExportDownload(tabKey) {
  const report = getReportById(currentReportDetailId);
  if (!report) return showToast('ไม่พบข้อมูลรายงาน');

  const safeTitle = sanitizeFileName(report.quizTitle);
  const progEl = document.getElementById('exportPdfProgressMsg');

  try {
    if (tabKey === 'excel') {
      const includeMC = document.getElementById('exportExcelIncludeMCContent')?.checked ?? true;
      const wb = buildCompleteResultsExcelWorkbook(report, includeMC);
      XLSX.writeFile(wb, `${safeTitle}_Complete_Results.xlsx`);
      // ล้างข้อมูลหน้า Live Results อัตโนมัติหลังดาวน์โหลดสำเร็จตามรูปที่ 4
      clearLiveResultsAfterExport(report.sessionId);
      showToast('✅ ดาวน์โหลด Excel (หัวข้อข้อสอบครบทุกตัวอักษร) และล้างข้อมูลหน้า Live Results เรียบร้อยแล้ว!');
      return;
    }

    if (tabKey === 'individual-pdf') {
      const selectedIndices = Array.from(document.querySelectorAll('.export-student-chk:checked')).map(c => Number(c.value));
      if (selectedIndices.length === 0) {
        return showToast('กรุณาเลือกผู้เข้าสอบอย่างน้อย 1 คน');
      }
      const includeImages = document.getElementById('exportPdfIncludeImages')?.checked ?? true;
      const showCorrect = document.getElementById('exportPdfShowCorrect')?.checked ?? true;
      const dlBtn = document.getElementById('btnExportIndividualPdfDownload');
      if (dlBtn) dlBtn.disabled = true;
      if (progEl) {
        progEl.style.display = 'block';
        progEl.textContent = '⏳ กำลังเตรียมรูปภาพและสร้างไฟล์ PDF รายบุคคล...';
      }

      const resolvedImgMap = await resolveAllQuestionImagesForPdf(report.questions || [], includeImages);

      if (selectedIndices.length === 1) {
        const stu = report.responses[selectedIndices[0]];
        if (progEl) progEl.textContent = `⏳ กำลังสร้าง PDF ของ ${stu.studentName}...`;
        const pdfBlob = await generateIndividualStudentPdfBlob(report, stu, resolvedImgMap, { showCorrect });
        const fileName = `${sanitizeFileName(stu.studentName)}_${safeTitle}.pdf`;
        triggerBlobDownload(pdfBlob, fileName);
      } else {
        const zip = new JSZip();
        for (let i = 0; i < selectedIndices.length; i++) {
          const stu = report.responses[selectedIndices[i]];
          if (progEl) progEl.textContent = `⏳ กำลังสร้าง PDF คนที่ ${i + 1}/${selectedIndices.length}: ${stu.studentName}...`;
          const pdfBlob = await generateIndividualStudentPdfBlob(report, stu, resolvedImgMap, { showCorrect });
          zip.file(`${sanitizeFileName(stu.studentName)}_${safeTitle}.pdf`, pdfBlob);
        }
        if (progEl) progEl.textContent = '📦 กำลังรวมไฟล์ PDF รายบุคคลเป็น ZIP...';
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerBlobDownload(zipBlob, `${safeTitle}_Individual_Student_PDFs.zip`);
      }

      if (dlBtn) dlBtn.disabled = false;
      if (progEl) progEl.style.display = 'none';

      // ล้างข้อมูลหน้า Live Results อัตโนมัติหลังดาวน์โหลดสำเร็จตามรูปที่ 4
      clearLiveResultsAfterExport(report.sessionId);
      showToast('✅ ส่งออก PDF รายบุคคล และล้างข้อมูลหน้า Live Results เรียบร้อยแล้ว!');
      return;
    }

    if (tabKey === 'summary-pdf') {
      showToast('⏳ กำลังสร้าง Results Summary PDF...');
      const showNames = document.getElementById('exportSummaryShowNames')?.checked ?? true;
      const pdfBlob = await generateResultsSummaryPdfBlob(report, showNames);
      triggerBlobDownload(pdfBlob, `${safeTitle}_Results_Summary.pdf`);
      clearLiveResultsAfterExport(report.sessionId);
      showToast('✅ ดาวน์โหลด Results Summary PDF และล้างข้อมูลหน้า Live Results เรียบร้อยแล้ว!');
      return;
    }

    if (tabKey === 'answer-key') {
      showToast('⏳ กำลังสร้าง Answer Key PDF...');
      const includeImages = document.getElementById('exportAnswerKeyIncludeImages')?.checked ?? true;
      const pdfBlob = await generateAnswerKeyPdfBlob(report, includeImages);
      triggerBlobDownload(pdfBlob, `${safeTitle}_Answer_Key.pdf`);
      showToast('✅ ดาวน์โหลด Answer Key PDF เรียบร้อยแล้ว!');
    }
  } catch (err) {
    console.error('Export error:', err);
    const dlBtn = document.getElementById('btnExportIndividualPdfDownload');
    if (dlBtn) dlBtn.disabled = false;
    if (progEl) progEl.style.display = 'none';
    showToast('เกิดข้อผิดพลาดระหว่างสร้างไฟล์: ' + err.message);
  }
}

async function handleExportSaveToDrive(tabKey) {
  const report = getReportById(currentReportDetailId);
  if (!report) return showToast('ไม่พบข้อมูลรายงาน');
  if (!appSettings.gasWebAppUrl) {
    return showToast('กรุณาเชื่อมต่อ Google Apps Script Web App URL ในหน้าตั้งค่าก่อน');
  }

  const safeTitle = sanitizeFileName(report.quizTitle);
  showToast('☁️ กำลังสร้างไฟล์และบันทึกลง Google Drive โฟลเดอร์ของข้อสอบ...');

  try {
    let base64Data = '';
    let fileName = '';
    let mimeType = '';

    if (tabKey === 'excel') {
      const includeMC = document.getElementById('exportExcelIncludeMCContent')?.checked ?? true;
      const wb = buildCompleteResultsExcelWorkbook(report, includeMC);
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      base64Data = wbout;
      fileName = `${safeTitle}_Complete_Results.xlsx`;
      mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else if (tabKey === 'individual-pdf') {
      const selectedIndices = Array.from(document.querySelectorAll('.export-student-chk:checked')).map(c => Number(c.value));
      if (selectedIndices.length === 0) return showToast('กรุณาเลือกผู้เข้าสอบอย่างน้อย 1 คน');
      const includeImages = document.getElementById('exportPdfIncludeImages')?.checked ?? true;
      const showCorrect = document.getElementById('exportPdfShowCorrect')?.checked ?? true;
      const resolvedImgMap = await resolveAllQuestionImagesForPdf(report.questions || [], includeImages);

      if (selectedIndices.length === 1) {
        const stu = report.responses[selectedIndices[0]];
        const pdfBlob = await generateIndividualStudentPdfBlob(report, stu, resolvedImgMap, { showCorrect });
        base64Data = await blobToBase64(pdfBlob);
        fileName = `${sanitizeFileName(stu.studentName)}_${safeTitle}.pdf`;
        mimeType = 'application/pdf';
      } else {
        const zip = new JSZip();
        for (const idx of selectedIndices) {
          const stu = report.responses[idx];
          const pdfBlob = await generateIndividualStudentPdfBlob(report, stu, resolvedImgMap, { showCorrect });
          zip.file(`${sanitizeFileName(stu.studentName)}_${safeTitle}.pdf`, pdfBlob);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        base64Data = await blobToBase64(zipBlob);
        fileName = `${safeTitle}_Individual_Student_PDFs.zip`;
        mimeType = 'application/zip';
      }
    } else if (tabKey === 'summary-pdf') {
      const showNames = document.getElementById('exportSummaryShowNames')?.checked ?? true;
      const pdfBlob = await generateResultsSummaryPdfBlob(report, showNames);
      base64Data = await blobToBase64(pdfBlob);
      fileName = `${safeTitle}_Results_Summary.pdf`;
      mimeType = 'application/pdf';
    } else {
      const includeImages = document.getElementById('exportAnswerKeyIncludeImages')?.checked ?? true;
      const pdfBlob = await generateAnswerKeyPdfBlob(report, includeImages);
      base64Data = await blobToBase64(pdfBlob);
      fileName = `${safeTitle}_Answer_Key.pdf`;
      mimeType = 'application/pdf';
    }

    const res = await callGoogleScript({
      action: 'saveReportToDrive',
      quizTitle: report.quizTitle,
      fileName: fileName,
      mimeType: mimeType,
      base64Data: base64Data,
      rootFolderId: DRIVE_IMAGES_ROOT_FOLDER_ID
    });

    if (res && res.status === 'ok') {
      clearLiveResultsAfterExport(report.sessionId);
      showToast(`☁️ บันทึกไฟล์ "${res.fileName}" ลงโฟลเดอร์ Google Drive และล้างหน้า Live Results เรียบร้อยแล้ว!`);
    } else {
      showToast('⚠️ กรุณาอัปเดตและ Deploy โค้ด Code.gs ใน Apps Script เพื่อเปิดใช้งาน Save to Drive (สามารถกดปุ่ม Download ลงเครื่องได้ทันที)');
    }
  } catch (err) {
    console.error(err);
    showToast('เกิดข้อผิดพลาดในการบันทึกไป Google Drive: ' + err.message);
  }
}

function handleExportEmail(tabKey) {
  const report = getReportById(currentReportDetailId);
  if (!report) return;
  const resps = sortStudentResponsesAsc(report.responses || []);
  const totalQ = (report.questions || []).length;
  const lines = [
    `รายงานผลสอบ: ${report.quizTitle}`,
    `ห้องสอบ: ${report.roomCode}`,
    `วันที่: ${formatSocrativeReportDate(report.finishedAt)}`,
    `จำนวนผู้เข้าสอบ: ${resps.length} คน | คะแนนเฉลี่ย: ${report.avgPercent || 0}%`,
    '',
    'รายชื่อผู้เข้าสอบและคะแนน:',
    ...resps.map((r, i) => `${i + 1}. ${r.studentName} — ${r.percent || 0}% (${r.score || 0}/${totalQ})`)
  ];
  const subject = encodeURIComponent(`[Hana Exam Report] ${report.quizTitle}`);
  const body = encodeURIComponent(lines.join('\n'));
  window.location.href = `mailto:?subject=${subject}&body=${body}`;
  showToast('✉ เปิดหน้าต่างอีเมลพร้อมสรุปผลคะแนนเรียบร้อยแล้ว');
}

function emailResultsToStudents() {
  handleExportEmail('summary');
}

// คงฟังก์ชันเก่าไว้เพื่อ backward compatibility
function exportCurrentReportToExcel() {
  const rp = getReportById(currentReportDetailId);
  if (rp) {
    currentReportDetailId = rp.id;
    handleExportDownload('excel');
  }
}

// ================= MODAL & UI HELPERS =================
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('open');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('open');
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const div = document.createElement('div');
  div.className = 'toast-msg';
  div.textContent = msg;
  container.appendChild(div);
  setTimeout(() => {
    div.style.opacity = '0';
    div.style.transition = 'opacity 0.3s';
    setTimeout(() => div.remove(), 300);
  }, 3600);
}

function escapeHtml(str) {
  if (str === undefined || str === null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
