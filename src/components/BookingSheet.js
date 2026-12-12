import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LAST_SEATING,
  MAX_GUESTS,
  OPEN_BOOKING_EVENT,
  OPENS_AT,
  SLOT_MINUTES,
  whatsappUrl,
} from '../utils/booking';
import './BookingSheet.css';

// Booking form: the visitor picks a day, time and party size, and "Send on
// WhatsApp" opens WhatsApp with the request already written, in the site's
// language. The restaurant confirms in the chat, as it does today.

const RESTAURANT_TZ = 'Europe/Tirane';

const pad = (n) => String(n).padStart(2, '0');
const minutesToTime = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// Today's date and time where the restaurant is, whatever the visitor's zone.
function restaurantNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: RESTAURANT_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map(({ type, value }) => [type, value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function slotsFor(isoDate, today) {
  // Same-day bookings start at least 30 minutes from now.
  const earliest = isoDate === today.date ? today.minutes + 30 : OPENS_AT;
  const slots = [];
  for (let m = OPENS_AT; m <= LAST_SEATING; m += SLOT_MINUTES) {
    if (m >= earliest) slots.push(minutesToTime(m));
  }
  return slots;
}

// Day and month names are written out: not every browser has Albanian ones.
const DATE_NAMES = {
  al: {
    days: ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'],
    months: ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'],
    format: (day, date, month) => `${day[0].toUpperCase()}${day.slice(1)}, ${date} ${month}`,
  },
  en: {
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    format: (day, date, month) => `${day} ${date} ${month}`,
  },
  it: {
    days: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'],
    months: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
    format: (day, date, month) => `${day[0].toUpperCase()}${day.slice(1)} ${date} ${month}`,
  },
};

function formatDate(isoDate, language) {
  const names = DATE_NAMES[language] || DATE_NAMES.al;
  const d = new Date(`${isoDate}T12:00:00Z`);
  return names.format(names.days[d.getUTCDay()], d.getUTCDate(), names.months[d.getUTCMonth()]);
}

function track(eventName, params) {
  if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
    window.gtag('event', eventName, params);
  }
}

function BookingSheet({ t, currentLanguage = 'al' }) {
  const copy = t.booking;
  const dialogRef = useRef(null);
  const nameRef = useRef(null);
  const [today, setToday] = useState(restaurantNow);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [guests, setGuests] = useState(2);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const tomorrow = addDays(today.date, 1);
  const todayHasSlots = slotsFor(today.date, today).length > 0;
  const slots = useMemo(() => (date ? slotsFor(date, today) : []), [date, today]);

  const open = useCallback((source) => {
    const now = restaurantNow();
    setToday(now);
    setDate((current) => {
      if (current && current >= now.date && slotsFor(current, now).length) return current;
      return slotsFor(now.date, now).length ? now.date : addDays(now.date, 1);
    });
    setShowErrors(false);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    document.documentElement.classList.add('booking-open');
    track('booking_open', { link_location: source });
  }, []);

  const close = useCallback(() => {
    document.documentElement.classList.remove('booking-open');
    const dialog = dialogRef.current;
    if (dialog?.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, []);

  // Unlock page scrolling however the dialog closes (button, Esc, backdrop).
  // Listened to directly: React does not pass the dialog's close event on.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const unlock = () => document.documentElement.classList.remove('booking-open');
    dialog.addEventListener('close', unlock);
    dialog.addEventListener('cancel', unlock);
    return () => {
      dialog.removeEventListener('close', unlock);
      dialog.removeEventListener('cancel', unlock);
      unlock();
    };
  }, []);

  useEffect(() => {
    const onOpen = (event) => open(event.detail?.source || 'page');
    window.addEventListener(OPEN_BOOKING_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BOOKING_EVENT, onOpen);
  }, [open]);

  // A slot that no longer exists for the chosen day is cleared.
  useEffect(() => {
    if (time && !slots.includes(time)) setTime('');
  }, [slots, time]);

  const nameValid = name.trim().length >= 2;
  const valid = Boolean(date && time && nameValid);

  const message = useMemo(() => {
    if (!valid) return '';
    const lines = [
      copy.message.greeting,
      '',
      `📅 ${copy.message.date}: ${formatDate(date, currentLanguage)}`,
      `🕐 ${copy.message.time}: ${time}`,
      `👥 ${copy.message.guests}: ${guests}`,
      `👤 ${copy.message.name}: ${name.trim()}`,
    ];
    if (note.trim()) lines.push(`📝 ${copy.message.note}: ${note.trim()}`);
    return lines.join('\n');
  }, [valid, copy, date, time, guests, name, note, currentLanguage]);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!valid) {
      setShowErrors(true);
      if (!nameValid) nameRef.current?.focus();
      return;
    }
    const daysAhead = Math.round(
      (new Date(`${date}T12:00:00Z`) - new Date(`${today.date}T12:00:00Z`)) / 86400000
    );
    track('whatsapp_click', {
      link_location: 'booking_form',
      party_size: guests,
      days_ahead: daysAhead,
      booking_time: time,
      language: currentLanguage,
      page_path: window.location.pathname,
    });
    const url = whatsappUrl(message);
    const win = window.open(url, '_blank');
    if (win) win.opener = null;
    else window.location.href = url;
    close();
  };

  const dayChoice = date === today.date ? 'today' : date === tomorrow ? 'tomorrow' : 'other';

  return (
    <dialog
      ref={dialogRef}
      id="booking"
      className="booking-sheet"
      aria-labelledby="booking-title"
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
    >
      <form className="booking-sheet__panel" onSubmit={handleSubmit} noValidate>
        <div className="booking-sheet__head">
          <div>
            <p className="booking-sheet__eyebrow">{copy.eyebrow}</p>
            <h2 id="booking-title" className="booking-sheet__title">{copy.title}</h2>
          </div>
          <button type="button" className="booking-sheet__close" onClick={close} aria-label={copy.close}>
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <fieldset className="booking-sheet__field">
          <legend>{copy.day}</legend>
          <div className="booking-sheet__chips">
            {todayHasSlots && (
              <button
                type="button"
                className={`booking-chip${dayChoice === 'today' ? ' is-selected' : ''}`}
                aria-pressed={dayChoice === 'today'}
                onClick={() => setDate(today.date)}
              >
                {copy.today}
              </button>
            )}
            <button
              type="button"
              className={`booking-chip${dayChoice === 'tomorrow' ? ' is-selected' : ''}`}
              aria-pressed={dayChoice === 'tomorrow'}
              onClick={() => setDate(tomorrow)}
            >
              {copy.tomorrow}
            </button>
            <label className={`booking-chip booking-chip--date${dayChoice === 'other' ? ' is-selected' : ''}`}>
              <span>{dayChoice === 'other' && date ? formatDate(date, currentLanguage) : copy.otherDay}</span>
              <input
                type="date"
                value={date}
                min={todayHasSlots ? today.date : tomorrow}
                max={addDays(today.date, 180)}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                aria-label={copy.otherDay}
              />
            </label>
          </div>
        </fieldset>

        <fieldset className="booking-sheet__field">
          <legend>{copy.time}</legend>
          <div className="booking-sheet__slots">
            {slots.map((slot) => (
              <button
                key={slot}
                type="button"
                className={`booking-chip booking-chip--slot${time === slot ? ' is-selected' : ''}`}
                aria-pressed={time === slot}
                onClick={() => setTime(slot)}
              >
                {slot}
              </button>
            ))}
          </div>
          {showErrors && !time && <p className="booking-sheet__error">{copy.errors.time}</p>}
        </fieldset>

        <div className="booking-sheet__row">
          <fieldset className="booking-sheet__field booking-sheet__field--guests">
            <legend>{copy.guests}</legend>
            <div className="booking-stepper">
              <button
                type="button"
                onClick={() => setGuests((g) => Math.max(1, g - 1))}
                disabled={guests <= 1}
                aria-label={copy.fewerGuests}
              >
                −
              </button>
              <output aria-live="polite">{guests}{guests >= MAX_GUESTS ? '+' : ''}</output>
              <button
                type="button"
                onClick={() => setGuests((g) => Math.min(MAX_GUESTS, g + 1))}
                disabled={guests >= MAX_GUESTS}
                aria-label={copy.moreGuests}
              >
                +
              </button>
            </div>
          </fieldset>

          <label className="booking-sheet__field booking-sheet__field--name">
            <span className="booking-sheet__label">{copy.name}</span>
            <input
              ref={nameRef}
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={copy.namePlaceholder}
              aria-invalid={showErrors && !nameValid}
              maxLength={60}
            />
            {showErrors && !nameValid && <span className="booking-sheet__error">{copy.errors.name}</span>}
          </label>
        </div>

        {guests >= 9 && <p className="booking-sheet__hint">{copy.largeGroup}</p>}

        <label className="booking-sheet__field">
          <span className="booking-sheet__label">
            {copy.note} <span className="booking-sheet__optional">{copy.optional}</span>
          </span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={copy.notePlaceholder}
            maxLength={160}
          />
        </label>

        <button type="submit" className="booking-sheet__submit">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
            <path d="M12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 005.68 1.45c6.55 0 11.89-5.34 11.89-11.9A11.82 11.82 0 0012.05 0zm0 21.79a9.87 9.87 0 01-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 01-1.51-5.27c0-5.45 4.44-9.88 9.89-9.88 5.45 0 9.88 4.43 9.88 9.88 0 5.45-4.44 9.9-9.89 9.9zm5.42-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.47-2.4-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.59-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.27-.2-.57-.35z" />
          </svg>
          {copy.submit}
        </button>
        <p className="booking-sheet__fineprint">{copy.fineprint}</p>
      </form>
    </dialog>
  );
}

export default BookingSheet;
