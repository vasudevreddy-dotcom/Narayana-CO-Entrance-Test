import {
  ClassExamProfile,
  ClassLevel,
  ClassQuestionBank,
  ExamSettings,
  Question,
} from '../types';

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const DEFAULT_CLASS_PROFILES: Record<ClassLevel, ClassExamProfile> = {
  '5th to 6th': {
    examTitle: '5th to 6th CO-SELECTION TEST',
    maxMarks: 240,
    questionCount: 60,
    durationMinutes: 120,
    syllabus: [],
    instructions: [],
    markingScheme: {
      correct: 4,
      wrong: -1,
      unattempted: 0,
    },
  },
  '6th to 7th': {
    examTitle: '6th to 7th CO-SELECTION TEST',
    maxMarks: 240,
    questionCount: 60,
    durationMinutes: 120,
    syllabus: [],
    instructions: [],
    markingScheme: {
      correct: 4,
      wrong: -1,
      unattempted: 0,
    },
  },
  '7th to 8th': {
    examTitle: '7th to 8th CO-SELECTION TEST',
    maxMarks: 240,
    questionCount: 60,
    durationMinutes: 120,
    syllabus: [
      {
        id: 'syl-7-math',
        subject: 'MATHEMATICS',
        topics:
          'Number system; Fractions & decimals; Algebra; Geometry; Mensuration; Data handling; Comparing quantities; Simple equations; Number series',
      },
      {
        id: 'syl-7-phy',
        subject: 'PHYSICS',
        topics: 'Heat; Motion and time; Electric current and its effects; Light.',
      },
      {
        id: 'syl-7-chem',
        subject: 'CHEMISTRY',
        topics:
          'Fibre to fabric; Acids, bases and salts; Physical and chemical changes.',
      },
    ],
    instructions: [
      'Verify your Student Name, Father Name, Phone Number, and Hall Ticket No. (if issued) carefully before starting the test.',
      'The test is of 2 hours duration.',
      'The Test consists of 60 questions. The maximum marks are 240.',
      'Subject-wise question split: Mathematics (1–20); Physics (21–40) & Chemistry (41–60).',
      'Once you click "Save & Next", you cannot go back to previous questions. Closing the tab, switching apps, or logging out will immediately auto-submit your test.',
    ],
    markingScheme: {
      correct: 4,
      wrong: -1,
      unattempted: 0,
    },
  },
  '8th to 9th': {
    examTitle: '8th to 9th CO-SELECTION TEST',
    maxMarks: 240,
    questionCount: 60,
    durationMinutes: 120,
    syllabus: [],
    instructions: [],
    markingScheme: {
      correct: 4,
      wrong: -1,
      unattempted: 0,
    },
  },
};

export const DEFAULT_SETTINGS: ExamSettings = {
  institutionName: 'NARAYANA EDUCATIONAL INSTITUTIONS',
  programSubtitle: 'CO-PROGRAM',
  logoDataUrl: '',
  defaultClassLevel: '7th to 8th',
  defaultQuestionTimeSeconds: 90,
  classProfiles: DEFAULT_CLASS_PROFILES,
  showScoreImmediately: true,
  appsScriptUrl: '',
  adminPin: '1234',
};

export const DEFAULT_QUESTIONS: Question[] = [];

export const DEFAULT_QUESTIONS_BY_CLASS: ClassQuestionBank = {
  '5th to 6th': [],
  '6th to 7th': [],
  '7th to 8th': [],
  '8th to 9th': [],
};

export const CODE_GS_TEMPLATE = `/**
 * Narayana CO Selection Test — Google Sheets Sync Backend (Code.gs)
 * Supports independent question papers for:
 *   5th to 6th | 6th to 7th | 7th to 8th | 8th to 9th
 *
 * SETUP STEPS:
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Delete any placeholder code and paste this entire script.
 * 3. Click Save, then optionally run "setupSheets" once to create the 3 tabs.
 * 4. Click Deploy -> New deployment -> Type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web App URL (.../exec) and paste it into the Teacher / Admin Panel.
 */

var COVER_SHEET_NAME = 'CoverConfig';
var QUESTIONS_SHEET_NAME = 'Questions';
var RESULTS_SHEET_NAME = 'Results';
var VALID_CLASSES = ['5th to 6th', '6th to 7th', '7th to 8th', '8th to 9th'];

function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var cSheet = ss.getSheetByName(COVER_SHEET_NAME);
  if (!cSheet) {
    cSheet = ss.insertSheet(COVER_SHEET_NAME);
    cSheet.appendRow(['Key', 'Value']);
    cSheet.setFrozenRows(1);
    cSheet.appendRow(['institutionName', 'NARAYANA EDUCATIONAL INSTITUTIONS']);
    cSheet.appendRow(['programSubtitle', 'CO-PROGRAM']);
    cSheet.appendRow(['defaultClassLevel', '7th to 8th']);
    cSheet.appendRow(['defaultQuestionTimeSeconds', '90']);
    cSheet.appendRow(['showScoreImmediately', 'true']);
  }

  var qSheet = ss.getSheetByName(QUESTIONS_SHEET_NAME);
  if (!qSheet) {
    qSheet = ss.insertSheet(QUESTIONS_SHEET_NAME);
    qSheet.appendRow([
      'Class Into',
      'Subject',
      'Question',
      'Option 1',
      'Option 2',
      'Option 3',
      'Option 4',
      'Correct Option',
      'Time Limit (s)',
      'Question ID',
      'Diagram Caption',
      'Diagram Data URL'
    ]);
    qSheet.setFrozenRows(1);
  }

  var rSheet = ss.getSheetByName(RESULTS_SHEET_NAME);
  if (!rSheet) {
    rSheet = ss.insertSheet(RESULTS_SHEET_NAME);
    rSheet.appendRow([
      'Timestamp',
      'Date',
      'Student Name',
      'Father Name',
      'Hall Ticket No.',
      'Phone Number',
      'Previous School Name',
      'Class Into',
      'Correct Count',
      'Wrong Count',
      'Unattempted Count',
      'Score',
      'Max Marks',
      'Submit Reason',
      'Duration (s)',
      'Question-by-Question Log'
    ]);
    rSheet.setFrozenRows(1);
  }
}

function doGet(e) {
  try {
    setupSheets();
    var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'getExamData';

    if (action === 'checkHT' || action === 'checkRoll') {
      var ht = String((e.parameter && (e.parameter.ht || e.parameter.roll)) || '').trim().toUpperCase();
      return jsonResponse({ ok: true, exists: hasHallTicketSubmitted(ht) });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var cover = readCoverConfig(ss.getSheetByName(COVER_SHEET_NAME));
    var questionsByClass = readQuestionsByClass(ss.getSheetByName(QUESTIONS_SHEET_NAME));
    var requestedClass = String((e && e.parameter && e.parameter.class) || '').trim();
    var matchedClass = VALID_CLASSES.indexOf(requestedClass) !== -1 ? requestedClass : '7th to 8th';

    return jsonResponse({
      ok: true,
      cover: cover,
      questionsByClass: questionsByClass,
      classLevel: matchedClass,
      questions: questionsByClass[matchedClass]
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    setupSheets();
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (payload.action === 'saveCover' && payload.cover) {
      writeCoverConfig(ss.getSheetByName(COVER_SHEET_NAME), payload.cover);
      return jsonResponse({ ok: true, saved: true });
    }

    if (payload.action === 'replaceClassQuestions' && Array.isArray(payload.questions)) {
      var rqSheet = ss.getSheetByName(QUESTIONS_SHEET_NAME);
      var rqClass = VALID_CLASSES.indexOf(payload.classLevel) !== -1 ? payload.classLevel : '';
      if (!rqClass) {
        return jsonResponse({ ok: false, error: 'Invalid classLevel. Must be one of: ' + VALID_CLASSES.join(', ') });
      }

      var headerRow = [
        'Class Into',
        'Subject',
        'Question',
        'Option 1',
        'Option 2',
        'Option 3',
        'Option 4',
        'Correct Option',
        'Time Limit (s)',
        'Question ID',
        'Diagram Caption',
        'Diagram Data URL'
      ];

      var preservedRows = [];
      if (rqSheet.getLastRow() > 1) {
        var existingValues = rqSheet.getDataRange().getValues();
        var oldHeaderFirst = String(existingValues[0][0] || '').toLowerCase();
        var oldHasClass = oldHeaderFirst.indexOf('class') !== -1;
        for (var er = 1; er < existingValues.length; er++) {
          var rowVals = existingValues[er];
          var rowClass = oldHasClass ? String(rowVals[0] || '').trim() : '7th to 8th';
          if (rowClass !== rqClass) {
            var padded = [];
            if (!oldHasClass) {
              padded.push(rowClass);
            }
            var copyLimit = oldHasClass ? 12 : 11;
            for (var c = 0; c < copyLimit; c++) {
              padded.push(rowVals[c] !== undefined ? rowVals[c] : '');
            }
            preservedRows.push(padded.slice(0, 12));
          }
        }
      }

      var newRows = [];
      var skippedDiagrams = 0;
      for (var n = 0; n < payload.questions.length; n++) {
        var nq = payload.questions[n];
        var nOpts = nq.options || {};
        var diagramUrl = String(nq.diagramDataUrl || '');
        if (diagramUrl.length > 45000) {
          diagramUrl = '';
          skippedDiagrams++;
        }
        newRows.push([
          rqClass,
          nq.subject || 'Mathematics',
          nq.text || '',
          nOpts['1'] || '',
          nOpts['2'] || '',
          nOpts['3'] || '',
          nOpts['4'] || '',
          nq.correctOption || '1',
          Number(nq.timeLimitSeconds || 90),
          String(nq.id || ('sheet-' + rqClass.replace(/\\s+/g, '-') + '-q-' + (n + 1))),
          String(nq.diagramCaption || ''),
          diagramUrl
        ]);
      }

      var finalRows = [headerRow].concat(preservedRows).concat(newRows);
      rqSheet.clearContents();
      rqSheet.getRange(1, 1, finalRows.length, headerRow.length).setValues(finalRows);
      rqSheet.setFrozenRows(1);

      return jsonResponse({
        ok: true,
        replaced: newRows.length,
        classLevel: rqClass,
        totalSheetRows: preservedRows.length + newRows.length,
        skippedDiagrams: skippedDiagrams
      });
    }

    if (payload.action === 'appendQuestions' && Array.isArray(payload.questions)) {
      var qSheet = ss.getSheetByName(QUESTIONS_SHEET_NAME);
      var classLevel = VALID_CLASSES.indexOf(payload.classLevel) !== -1 ? payload.classLevel : '7th to 8th';
      var headers = qSheet.getLastRow() > 0 ? qSheet.getRange(1, 1, 1, qSheet.getLastColumn()).getValues()[0] : [];
      var hasClassCol = headers.length > 0 && String(headers[0] || '').toLowerCase().indexOf('class') !== -1;

      for (var i = 0; i < payload.questions.length; i++) {
        var q = payload.questions[i];
        var opts = q.options || {};
        var qDiag = String(q.diagramDataUrl || '');
        if (qDiag.length > 45000) qDiag = '';
        if (hasClassCol) {
          qSheet.appendRow([
            classLevel,
            q.subject || 'Mathematics',
            q.text || '',
            opts['1'] || '',
            opts['2'] || '',
            opts['3'] || '',
            opts['4'] || '',
            q.correctOption || '1',
            Number(q.timeLimitSeconds || 90),
            String(q.id || ''),
            String(q.diagramCaption || ''),
            qDiag
          ]);
        } else {
          qSheet.appendRow([
            q.subject || 'Mathematics',
            q.text || '',
            opts['1'] || '',
            opts['2'] || '',
            opts['3'] || '',
            opts['4'] || '',
            q.correctOption || '1',
            Number(q.timeLimitSeconds || 90)
          ]);
        }
      }
      return jsonResponse({ ok: true, appended: payload.questions.length, classLevel: classLevel });
    }

    if (payload.action === 'submitResult' || payload.studentName) {
      var rSheet = ss.getSheetByName(RESULTS_SHEET_NAME);
      var logArray = Array.isArray(payload.questionLog) ? payload.questionLog : [];
      var formattedLog = logArray.map(function(item) {
        var chosen = item.selectedOption ? item.selectedOption : 'Unattempted';
        var markStr = item.marksAwarded > 0 ? ('+' + item.marksAwarded) : String(item.marksAwarded);
        return 'Q' + item.questionNumber + '[' + (item.subject || 'Gen') + ']:' + chosen + '/' + item.correctOption + '(' + markStr + ',' + item.timeSpentSeconds + 's)';
      }).join(' | ');

      rSheet.appendRow([
        payload.timestamp || new Date().toISOString(),
        payload.examDate || '',
        payload.studentName || '',
        payload.fatherName || '',
        String(payload.hallTicketNo || '').trim().toUpperCase(),
        payload.phoneNumber || '',
        payload.previousSchool || '',
        payload.classInto || '',
        Number(payload.correctCount || 0),
        Number(payload.wrongCount || 0),
        Number(payload.unattemptedCount || 0),
        Number(payload.finalScore || 0),
        Number(payload.maxMarks || 240),
        payload.submitReason || 'Completed',
        Number(payload.durationSeconds || 0),
        formattedLog
      ]);

      return jsonResponse({ ok: true, saved: true });
    }

    if (payload.action === 'deleteResult') {
      var delSheet = ss.getSheetByName(RESULTS_SHEET_NAME);
      if (!delSheet || delSheet.getLastRow() <= 1) {
        return jsonResponse({ ok: true, deleted: 0 });
      }
      var targetTs = String(payload.timestamp || '').trim();
      var targetHt = String(payload.hallTicketNo || '').trim().toUpperCase();
      var targetName = String(payload.studentName || '').trim().toLowerCase();
      var targetClass = String(payload.classInto || '').trim().toLowerCase();

      var allRows = delSheet.getDataRange().getValues();
      var deletedCount = 0;
      for (var r = allRows.length - 1; r >= 1; r--) {
        var rowTsRaw = allRows[r][0];
        var rowTs = rowTsRaw instanceof Date ? rowTsRaw.toISOString() : String(rowTsRaw || '').trim();
        var rowName = String(allRows[r][2] || '').trim().toLowerCase();
        var rowHt = String(allRows[r][4] || '').trim().toUpperCase();
        var rowClass = String(allRows[r][7] || '').trim().toLowerCase();

        var tsMatch = targetTs && (rowTs === targetTs || (rowTs && targetTs && rowTs.slice(0, 19) === targetTs.slice(0, 19)));
        var htMatch = targetHt ? rowHt === targetHt : true;
        var identityMatch = (!targetHt && targetName && rowName === targetName && (!targetClass || rowClass === targetClass));

        if ((tsMatch && htMatch) || (tsMatch && identityMatch)) {
          delSheet.deleteRow(r + 1);
          deletedCount++;
          break;
        }
      }
      return jsonResponse({ ok: true, deleted: deletedCount });
    }

    if (payload.action === 'clearClassResults' && payload.classLevel) {
      var clrSheet = ss.getSheetByName(RESULTS_SHEET_NAME);
      if (!clrSheet || clrSheet.getLastRow() <= 1) {
        return jsonResponse({ ok: true, deleted: 0 });
      }
      var clrClass = String(payload.classLevel || '').trim().toLowerCase();
      var clrRows = clrSheet.getDataRange().getValues();
      var clrCount = 0;
      for (var cr = clrRows.length - 1; cr >= 1; cr--) {
        var rClass = String(clrRows[cr][7] || '').trim().toLowerCase();
        if (rClass === clrClass) {
          clrSheet.deleteRow(cr + 1);
          clrCount++;
        }
      }
      return jsonResponse({ ok: true, deleted: clrCount, classLevel: payload.classLevel });
    }

    return jsonResponse({ ok: false, error: 'Unsupported action' });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function readCoverConfig(sheet) {
  var map = {};
  if (!sheet) return map;
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var k = String(rows[i][0] || '').trim();
    if (!k) continue;
    map[k] = String(rows[i][1] !== undefined ? rows[i][1] : '').trim();
  }
  return map;
}

function writeCoverConfig(sheet, cover) {
  sheet.clearContents();
  sheet.appendRow(['Key', 'Value']);
  var keys = Object.keys(cover);
  for (var i = 0; i < keys.length; i++) {
    var val = cover[keys[i]];
    sheet.appendRow([keys[i], typeof val === 'object' ? JSON.stringify(val) : String(val)]);
  }
}

function readQuestionsByClass(sheet) {
  var bank = {
    '5th to 6th': [],
    '6th to 7th': [],
    '7th to 8th': [],
    '8th to 9th': []
  };
  if (!sheet) return bank;
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return bank;

  var headerFirst = String(values[0][0] || '').toLowerCase();
  var hasClassCol = headerFirst.indexOf('class') !== -1;
  var offset = hasClassCol ? 1 : 0;
  var letterMap = { A: '1', B: '2', C: '3', D: '4' };

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var classKey = hasClassCol ? String(row[0] || '').trim() : '7th to 8th';
    if (VALID_CLASSES.indexOf(classKey) === -1) classKey = '7th to 8th';

    var subject = String(row[0 + offset] || 'Mathematics').trim();
    var text = String(row[1 + offset] || '').trim();
    if (!text) continue;

    var rawCorrect = String(row[6 + offset] || '1').trim().toUpperCase();
    var correct = letterMap[rawCorrect] || rawCorrect;
    if (['1', '2', '3', '4'].indexOf(correct) === -1) correct = '1';

    var timeLimit = parseInt(row[7 + offset], 10);
    if (isNaN(timeLimit) || timeLimit < 10) timeLimit = 90;

    var qId = hasClassCol ? String(row[9] || '').trim() : '';
    var diagCaption = hasClassCol ? String(row[10] || '').trim() : '';
    var diagUrl = hasClassCol ? String(row[11] || '').trim() : '';

    var item = {
      id: qId || ('sheet-' + classKey.replace(/\\s+/g, '-') + '-q-' + i),
      subject: subject || 'Mathematics',
      text: text,
      options: {
        '1': String(row[2 + offset] || '').trim(),
        '2': String(row[3 + offset] || '').trim(),
        '3': String(row[4 + offset] || '').trim(),
        '4': String(row[5 + offset] || '').trim()
      },
      correctOption: correct,
      timeLimitSeconds: timeLimit
    };
    if (diagCaption) item.diagramCaption = diagCaption;
    if (diagUrl) item.diagramDataUrl = diagUrl;

    bank[classKey].push(item);
  }
  return bank;
}

function hasHallTicketSubmitted(normalizedHT) {
  if (!normalizedHT) return false;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rSheet = ss.getSheetByName(RESULTS_SHEET_NAME);
  if (!rSheet) return false;
  var lastRow = rSheet.getLastRow();
  if (lastRow < 2) return false;
  // Column 5 is "Hall Ticket No."
  var values = rSheet.getRange(2, 5, lastRow - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '').trim().toUpperCase() === normalizedHT) {
      return true;
    }
  }
  return false;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
