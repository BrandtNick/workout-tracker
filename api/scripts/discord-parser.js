import {createHash} from 'node:crypto';
import {localDate, historicalWorkoutSchema} from '../src/domain.js';

const DAY = /^(?:dag|dah|dga)\s*(\d+)\b(.*)$/i;
const DATE = /—\s*(\d{1,2})\/(\d{1,2})\/(\d{2}),/;
const MONTHS = {januari: 1, februari: 2, mars: 3, april: 4, maj: 5, juni: 6, juli: 7, aug: 8, augusti: 8, september: 9, oktober: 10, november: 11, december: 12};
const shiftDate = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const number = value => Number(value.replace(',', '.'));

export const noonInStockholm = date => {
  // Resolve a date-only record to local noon, without pretending message-posting
  // times were workout times. Import metadata keeps this distinction visible.
  const noon = new Date(`${date}T12:00:00Z`);
  const formatted = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23'}).format(noon);
  return new Date(noon.getTime() - (Number(formatted) - 12) * 3600000).toISOString();
};

const normalizeExercise = value => {
  const clean = value.trim().replace(/^[-+:\s]+|[-+:\s]+$/g, '').replace(/\s+/g, ' ');
  const key = clean.toLowerCase();
  const aliases = [
    [/^(srodd omv grepp|stångrodd omvänt grepp)$/, 'Barbell row (reverse grip)'],
    [/^stångrodd$/, 'Barbell row'], [/^(squats?|knäböj|böj)$/, 'Squat'], [/^marklyft$/, 'Deadlift'],
    [/^(z curls?|zstång curl|bicepscurl z ?stång)$/, 'EZ-bar curl'],
    [/^hammer ?curls?$/, 'Hammer curl'], [/^hantel ?curls?$/, 'Dumbbell curl'],
    [/^hantelrodd$/, 'Dumbbell row'], [/^sne hantelpress$/, 'Incline dumbbell press'],
    [/^(hantelpress|hantel bröstpress)$/, 'Dumbbell press'], [/^sne bröstpress$/, 'Incline chest press'],
    [/^bröstpress$/, 'Chest press'], [/^(bröst flyes|flyes)$/, 'Chest fly'],
    [/^reverse flyes$/, 'Reverse fly'], [/^vadpress$/, 'Calf raise'],
    [/^(axel framlyft|axelframlyft|vikt axel framlyft)$/, 'Front raise'],
    [/^(axel sidolyft|axelsidolyft)$/, 'Lateral raise'], [/^axelpress$/, 'Shoulder press'],
    [/^(triceps overhead ext|triceps overhead)$/, 'Overhead triceps extension'],
    [/^(triceps kickback|kickbaxk)$/, 'Triceps kickback'],
    [/^(bänk situps|mage bänk)$/, 'Bench sit-up'], [/^ab crunch(?:es)?$/, 'Ab crunch'],
    [/^benlyft$/, 'Leg raise'], [/^sidocrunches$/, 'Side crunch'],
    [/^frivändningar$/, 'Clean'], [/^pullover$/, 'Pullover'], [/^dips$/, 'Dip'],
    [/^hk$/, 'High knees'], [/^tvist(?:ar)?$/, 'Twists'], [/^(uc|uppercuts?)$/, 'Uppercut'],
  ];
  return aliases.find(([pattern]) => pattern.test(key))?.[1] || clean;
};

export const parseExerciseLine = raw => {
  const line = raw.trim();
  if (!line || /^(uppvärm|rehab|cykel|löp|promen|promme)/i.test(line)) return null;
  if (/\d\s*x\s*\d\s*x\s*\d/i.test(line) || /\då/.test(line)) return null;
  if (/[?]/.test(line)) return null;
  // Parse only a single named exercise per line. Circuits with several names
  // sharing counts/load remain verbatim notes rather than fabricated sets.
  const pattern = /(\d+)\s*x\s*\(?\s*(\d+(?:\s*,\s*\d+)*)\s*\)?/gi;
  const matches = [...line.matchAll(pattern)];
  if (matches.length !== 1) return null;
  const match = matches[0];
  const count = Number(match[1]);
  const reps = match[2].split(',').map(value => Number(value.trim()));
  if (count < 1 || count > 100 || (reps.length !== 1 && reps.length !== count)) return null;
  const weights = [...line.matchAll(/(\d+(?:[.,]\d+)?)\s*kg\b/gi)];
  if (weights.length > 1) return null;
  const weight = weights.length ? number(weights[0][1]) : null;
  let name = line.replace(match[0], '').replace(/\d+(?:[.,]\d+)?\s*kg\b/gi, '')
    .replace(/\([^)]*\)/g, '').replace(/->/g, '').replace(/\bhantlar\b/gi, '').trim();
  if (!name || name.length > 80 || /[,;+]|\boch\b|\bmed\b|\bhk slag\b|raka slag/i.test(name)) return null;
  // "3x90" or an unnamed warm-up is not enough to identify an exercise.
  if (!/[a-zåäö]/i.test(name)) return null;
  name = normalizeExercise(name);
  return {name, notes: raw, sets: Array.from({length: count}, (_, i) => ({weight, reps: reps.length === 1 ? reps[0] : reps[i], completed: true}))};
};

const parseCardioLine = raw => {
  const starts = [...raw.matchAll(/\b(cykel|löpning|promenad|promme|löpband)\b/gi)];
  return starts.map((match, i) => {
    const text = raw.slice(match.index, starts[i + 1]?.index ?? raw.length).trim();
    const kind = match[1].toLowerCase();
    const activity = kind === 'cykel' ? 'bike' : /^(promenad|promme)$/.test(kind) || (kind === 'löpband' && /\bgå(?:ng)?/i.test(text)) ? 'walking' : 'running';
    const distances = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(km|knäm|kn|mil|k)\b(?!\s*\/\s*h)/gi)];
    let distanceKm = distances.length ? distances.reduce((sum, d) => sum + number(d[1]) * (d[2].toLowerCase() === 'mil' ? 10 : 1), 0) : undefined;
    if (!distanceKm && /\bmilen\b/i.test(text)) distanceKm = 10;
    const minutes = text.match(/(?<![\d-])(\d+(?:[.,]\d+)?)\s*min\b/i);
    const pace = text.match(/\b(\d{1,2}):(\d{2})\s*\/\s*km/i);
    let durationSeconds = minutes ? Math.round(number(minutes[1]) * 60) : null;
    let durationBasis = minutes ? 'recorded' : 'not-recorded';
    if (durationSeconds === null && pace && distanceKm) {
      durationSeconds = Math.round((Number(pace[1]) * 60 + Number(pace[2])) * distanceKm);
      durationBasis = 'calculated-from-recorded-pace';
    }
    const correctedUnits = distances.filter(d => ['kn', 'k', 'knäm'].includes(d[2].toLowerCase())).map(d => d[0]);
    return {activity, durationSeconds, ...(distanceKm ? {distanceKm} : {}), durationBasis, raw: text, correctedUnits};
  });
};

export const parseDiscordLog = (source, {startDate, capturedDate = '2026-10-31', supplement = ''} = {}) => {
  const entries = [];
  let current = null;
  let header = '';
  let headerDate = null;
  let group = 0;
  let context = [];
  let pendingDate = false;
  const mergedCopies = [];
  const flush = () => {if (current) {current.rawText = current.lines.join('\n').trim(); entries.push(current); current = null;}};
  for (const input of [{name: 'message.txt', text: source}, {name: 'message-supplement.txt', text: supplement}]) {
  if (!input.text) continue;
  header = ''; headerDate = null; context = []; group++; pendingDate = false;
  for (const [index, raw] of input.text.replace(/\r\n/g, '\n').split('\n').entries()) {
    const line = raw.trim();
    if (line.includes('—')) {
      flush(); header = line; group++; context = [];
      const date = line.match(DATE);
      headerDate = date ? `20${date[3]}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}`
        : /Yesterday at/i.test(line) ? shiftDate(capturedDate, -1) : /Today at/i.test(line) ? capturedDate : null;
      pendingDate = !headerDate;
    } else if (pendingDate && /^\d{1,2}\/\d{1,2}\/\d{2},/.test(line)) {
      const date = line.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}),/);
      headerDate = `20${date[3]}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}`;
      header += ` ${line}`; pendingDate = false;
    } else {
      const day = line.match(DAY);
      if (day) {
        flush();
        current = {day: Number(day[1]), heading: day[2], header, headerDate, group, context: [...context], sourceName: input.name, line: index + 1, lines: [raw]};
        context = [];
      } else if (current) current.lines.push(raw);
      else if (line) context.push(line);
    }
  }
  flush();
  }
  if (!entries.length) throw new Error('No numbered workout entries found');
  entries.sort((a, b) => a.day - b.day || (a.headerDate || '').localeCompare(b.headerDate || ''));
  const seenCopies = new Map();
  const uniqueEntries = entries.filter(entry => {
    const normalized = [entry.heading.replace(/^\s*:/, '').trim(), ...entry.lines.slice(1)]
      .join(' ').replace(/\(edited\)/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const identity = `${entry.day}:${entry.headerDate}:${normalized}`;
    const existing = seenCopies.get(identity);
    if (existing) {
      mergedCopies.push({day: entry.day, source: entry.sourceName, line: entry.line, description: 'Identical day/date/activity copy already present in original file'});
      existing.duplicateSources = [...(existing.duplicateSources || []), {source: entry.sourceName, rawText: entry.rawText}];
      return false;
    }
    seenCopies.set(identity, entry);
    return true;
  });
  entries.splice(0, entries.length, ...uniqueEntries);
  // Explicit workout dates in early edited multi-day messages are stronger
  // anchors than their message-posting dates.
  const anchors = [];
  for (const entry of entries) {
    const match = entry.heading.match(/\(?\s*(\d{1,2})\s*(januari|februari|mars|april|maj|juni|juli|aug(?:usti)?|september|oktober|november|december)/i);
    if (!match || !entry.headerDate) continue;
    const year = entry.headerDate.slice(0, 4);
    const date = `${year}-${String(MONTHS[match[2].toLowerCase()]).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    anchors.push({day: entry.day, date, startDate: shiftDate(date, 1 - entry.day)});
  }
  const anchorVotes = new Map();
  for (const anchor of anchors) anchorVotes.set(anchor.startDate, (anchorVotes.get(anchor.startDate) || 0) + 1);
  const ranked = [...anchorVotes].sort((a, b) => b[1] - a[1]);
  const inferredStart = startDate || ranked[0]?.[0];
  if (!inferredStart || (!startDate && ranked.length > 1 && ranked[0][1] === ranked[1][1])) throw new Error('Cannot establish a reliable start date; provide --start-date');
  const corrections = [];
  const unresolved = [];
  const occurrences = new Map();
  let offset = 0;
  let priorDay = 0;
  for (const entry of entries) {
    occurrences.set(entry.day, (occurrences.get(entry.day) || 0) + 1);
    if (entry.day === priorDay) {
      // Two entries with the same number on separate consecutive dated
      // messages are retained separately, never silently deduplicated.
      const previous = entries[entries.indexOf(entry) - 1];
      if (previous.headerDate && entry.headerDate === shiftDate(previous.headerDate, 1)) {
        offset++;
        corrections.push({day: entry.day, kind: 'duplicate-day-number', line: entry.line, description: 'Separate consecutive dated messages retained as separate training days'});
      } else unresolved.push({day: entry.day, line: entry.line, description: 'Duplicate number without clear consecutive dates'});
    }
    const correctionNote = entry.context.join(' ');
    const skip = correctionNote.match(/hoppa\s+(\d+)/i);
    if (skip && offset > 0 && Number(skip[1]) === entry.day - 1) {
      offset--;
      corrections.push({day: Number(skip[1]), kind: 'documented-numbering-correction', description: correctionNote});
    }
    entry.date = shiftDate(inferredStart, entry.day - 1 + offset);
    entry.dateBasis = offset ? 'numbered-day-with-documented-offset' : 'numbered-day';
    priorDay = entry.day;
  }
  // In a multi-day message, the last numbered day commonly matches the posting
  // date; earlier entries are backfilled days, not duplicate posting dates.
  const groups = new Map();
  for (const entry of entries) groups.set(entry.group, [...(groups.get(entry.group) || []), entry]);
  for (const groupEntries of groups.values()) {
    const last = groupEntries.at(-1);
    const isEditedEarlySummary = groupEntries.length > 1 && last.day <= 139;
    if (last.headerDate && last.date !== last.headerDate && !isEditedEarlySummary) {
      unresolved.push({day: last.day, line: last.line, numberedDate: last.date, messageDate: last.headerDate, description: 'Numbered workout date differs from the last day in its message'});
    }
  }

  const workouts = [];
  const weights = [];
  const unstructured = [];
  const activityLabels = {bike: 'Training bike', running: 'Running', walking: 'Walking', conditioning: 'Conditioning'};
  const isConditioning = line => /\bhk\b|höga knä|\buc\b|uppercut|tvist|slag|skuggbox|tabata|boxpass|boxning|hopprep|bicepsdans|hantelövningar|hantlar övningar/i.test(line);
  for (const entry of entries) {
    const body = [entry.heading.replace(/^\s*[^:]*:\s*/, ''), ...entry.lines.slice(1)].join('\n').trim();
    const lines = body.split('\n').map(line => line.trim()).filter(Boolean);
    const cardio = lines.flatMap(parseCardioLine);
    const exercises = lines.filter(line => !isConditioning(line)).map(parseExerciseLine).filter(Boolean);
    const remaining = lines.filter(line => !parseCardioLine(line).length && !parseExerciseLine(line) && !/^vikt\s*\d/i.test(line));
    const conditioningLines = lines.filter(isConditioning);
    const rehabLines = lines.filter(line => /rehab|^\d+\s*x\s*\d+\s*x\s*\d+/i.test(line));
    if (conditioningLines.length || (!cardio.length && !exercises.length && rehabLines.length)) {
      const drills = [...conditioningLines, ...rehabLines].map(line => ({
        name: /rehab/i.test(line) ? 'Rehab' : /^(?:hk|höga knä)\b/i.test(line) ? 'High knees' : /^tvist/i.test(line) ? 'Twists' : /^(?:uc|uppercut)/i.test(line) ? 'Uppercuts' : /hopprep/i.test(line) ? 'Jump rope' : 'Conditioning circuit',
        notes: line, sets: [],
      }));
      cardio.push({activity: 'conditioning', durationSeconds: null, durationBasis: 'not-recorded', raw: conditioningLines.join('\n'), drills});
    }
    const notes = `Discord · Day ${entry.day}\n${entry.rawText}`;
    const metadata = {
      source: 'discord', dayNumber: entry.day, sourceLine: entry.line, sourceHeader: entry.header,
      sourceName: entry.sourceName, duplicateSources: entry.duplicateSources || [],
      rawText: entry.rawText, dateOnly: true, date: entry.date, dateBasis: entry.dateBasis,
    };
    const base = {startedAt: noonInStockholm(entry.date), status: 'completed', notes};
    const counts = new Map();
    for (const activity of cardio) {
      const nth = counts.get(activity.activity) || 0;
      counts.set(activity.activity, nth + 1);
      const importKey = `discord:${entry.date}:day-${entry.day}:cardio-${activity.activity}-${nth}`;
      const workout = {...base, title: `${activityLabels[activity.activity]} · Day ${entry.day}`, type: 'cardio',
        activity: activity.activity, durationSeconds: activity.durationSeconds,
        ...(activity.distanceKm ? {distanceKm: activity.distanceKm} : {})};
      historicalWorkoutSchema.parse(workout);
      if (activity.drills) workout.drills = activity.drills;
      workouts.push({...workout, importKey, import: {...metadata, durationBasis: activity.durationBasis}});
      if (activity.correctedUnits?.length) corrections.push({day: entry.day, kind: 'distance-unit-typo', original: activity.correctedUnits, description: 'Interpreted the unit as km; original spelling is preserved in the session notes'});
    }
    // A vague home session or rehab is kept as an honest note-only strength
    // record. General comments alongside detailed exercises stay in notes.
    const hasUnstructuredTraining = remaining.some(line => !conditioningLines.includes(line) && !rehabLines.includes(line) && /hemma\s?pass|kort pass|hantel|mage|ben|\d\s*x\s*\d/i.test(line));
    if (exercises.length || hasUnstructuredTraining || !cardio.length) {
      const workout = {...base, title: `${exercises.length ? 'Strength' : 'Home training / rehab'} · Day ${entry.day}`, type: 'strength', exercises};
      historicalWorkoutSchema.parse(workout);
      workouts.push({...workout, importKey: `discord:${entry.date}:day-${entry.day}:strength`, import: metadata});
    }
    if (remaining.length) unstructured.push({day: entry.day, date: entry.date, lines: remaining});
    const weightMatches = [...body.matchAll(/\bvikt\s*:?\s*(\d{2,3}(?:[.,]\d+)?)\s*kg/gi)];
    // Early entries sometimes put body weight immediately after the day/date.
    if (!weightMatches.length) {
      const prefix = entry.heading.replace(/^\s*:\s*/, '')
        .replace(/^\s*(?:\([^)]*\)|\d{1,2}\s*[a-zåäö]+)\s*:?\s*/i, '');
      const inline = prefix.match(/^\s*(\d{2,3}(?:[.,]\d+)?)\s*kg\b/);
      if (inline) weightMatches.push(inline);
    }
    for (const [index, match] of weightMatches.entries()) {
      weights.push({weight: number(match[1]), timestamp: noonInStockholm(entry.date), importKey: `discord:${entry.date}:day-${entry.day}:weight-${index}`, import: metadata});
    }
  }
  const uniqueDays = [...new Set(entries.map(entry => entry.day))];
  const missingNumbers = Array.from({length: Math.max(...uniqueDays)}, (_, i) => i + 1).filter(day => !uniqueDays.includes(day));
  const documentedSkips = new Set(corrections.filter(c => c.kind === 'documented-numbering-correction').map(c => c.day));
  const dates = [...new Set(entries.map(entry => entry.date))].sort();
  const missingDates = [];
  for (let date = dates[0]; date <= dates.at(-1); date = shiftDate(date, 1)) if (!dates.includes(date)) missingDates.push(date);
  const duplicates = [...occurrences].filter(([, count]) => count > 1).map(([day, count]) => ({day, count}));
  const keys = workouts.map(w => w.importKey);
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate import identities detected; review the source before applying');
  const report = {
    sourceSha256: createHash('sha256').update(source).digest('hex'),
    supplementSha256: supplement ? createHash('sha256').update(supplement).digest('hex') : null,
    mergedCopies, entries: entries.length,
    numberedDayRange: [Math.min(...uniqueDays), Math.max(...uniqueDays)], startDate: inferredStart,
    dateRange: [dates[0], dates.at(-1)], distinctRecordedDates: dates.length,
    missingDayNumbers: missingNumbers.filter(day => !documentedSkips.has(day)), missingDates,
    duplicates, dateAnchors: anchors, corrections, unresolved,
    sessions: workouts.length, strengthSessions: workouts.filter(w => w.type === 'strength').length,
    cardioSessions: workouts.filter(w => w.type === 'cardio').length,
    cardioActivities: Object.fromEntries(Object.keys(activityLabels).map(activity => [activity, workouts.filter(w => w.type === 'cardio' && w.activity === activity).length])),
    cardioWithoutDuration: workouts.filter(w => w.type === 'cardio' && w.durationSeconds === null).length,
    derivedDurations: workouts.filter(w => w.import.durationBasis === 'calculated-from-recorded-pace').length,
    noteOnlyStrength: workouts.filter(w => w.type === 'strength' && !w.exercises.length).length,
    exercises: workouts.filter(w => w.type === 'strength').reduce((sum, w) => sum + w.exercises.length, 0),
    setsWithoutLoad: workouts.filter(w => w.type === 'strength').flatMap(w => w.exercises).flatMap(e => e.sets).filter(s => s.weight === null).length,
    bodyWeights: weights.length, unstructured,
    policy: 'Only recorded dates are imported; no workouts, durations, loads or reps are invented. Date-only entries use local noon, not message-posting times. Original text is retained on every session.',
  };
  for (const workout of workouts) {
    if (localDate(workout.startedAt, 'Europe/Stockholm') !== workout.import.date) throw new Error('Import timezone conversion failed');
  }
  return {report, entries, workouts, weights};
};
