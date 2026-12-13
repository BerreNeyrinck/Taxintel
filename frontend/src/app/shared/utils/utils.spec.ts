import { bearing, distanceMeters } from './geo';
import { clamp, gauss, seededRandom } from './math';
import {
  addDays,
  addMinutes,
  addMonths,
  formatTime,
  fromIsoDate,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toIsoDate,
  weekdayShort,
} from './time';

const CENTRAAL = { lat: 51.2172, lng: 4.4211 };
const BERCHEM = { lat: 51.1993, lng: 4.4325 };

describe('geo utils', () => {
  it('measures zero metres to itself and the same distance both ways', () => {
    expect(distanceMeters(CENTRAAL, CENTRAAL)).toBe(0);
    expect(distanceMeters(CENTRAAL, BERCHEM)).toBeCloseTo(distanceMeters(BERCHEM, CENTRAAL), 6);
  });

  it('gives a realistic distance between two Antwerp stations', () => {
    const d = distanceMeters(CENTRAAL, BERCHEM);
    expect(d).toBeGreaterThan(2000);
    expect(d).toBeLessThan(2400);
  });

  it('gives compass headings between 0 and 360', () => {
    expect(bearing({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(0, 6); // north
    expect(bearing({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(90, 6); // east
    expect(bearing({ lat: 1, lng: 0 }, { lat: 0, lng: 0 })).toBeCloseTo(180, 6); // south
    expect(bearing({ lat: 0, lng: 1 }, { lat: 0, lng: 0 })).toBeCloseTo(270, 6); // west
  });
});

describe('math utils', () => {
  it('clamps into the range', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(50, 0, 10)).toBe(10);
  });

  it('gauss is 1 at the mean and symmetric', () => {
    expect(gauss(3, 3, 1)).toBe(1);
    expect(gauss(2, 3, 1)).toBeCloseTo(gauss(4, 3, 1), 12);
    expect(gauss(5, 3, 1)).toBeLessThan(gauss(4, 3, 1));
  });

  it('seeded random repeats for the same seed and stays in [0, 1)', () => {
    const a = seededRandom('antwerp');
    const b = seededRandom('antwerp');
    const c = seededRandom('ghent');
    const first = Array.from({ length: 50 }, a);
    expect(Array.from({ length: 50 }, b)).toEqual(first);
    expect(Array.from({ length: 50 }, c)).not.toEqual(first);
    expect(first.every((x) => x >= 0 && x < 1)).toBeTrue();
  });
});

describe('time utils', () => {
  const friday = new Date(2026, 9, 30, 21, 5); // Fri 30 Oct 2026, 21:05 local time

  it('formats a 24h time with leading zeros', () => {
    expect(formatTime(friday)).toBe('21:05');
    expect(formatTime(new Date(2026, 0, 1, 7, 3))).toBe('07:03');
  });

  it('round-trips ISO dates without a time zone shift', () => {
    expect(toIsoDate(friday)).toBe('2026-10-30');
    expect(toIsoDate(fromIsoDate('2026-03-29'))).toBe('2026-03-29'); // daylight saving day
    expect(fromIsoDate('2026-10-30').getHours()).toBe(0);
  });

  it('finds the Monday of the week', () => {
    expect(toIsoDate(startOfWeek(friday))).toBe('2026-10-26');
    expect(toIsoDate(startOfWeek(new Date(2026, 10, 1)))).toBe('2026-10-26'); // a Sunday belongs to the week before
    expect(toIsoDate(startOfWeek(new Date(2026, 9, 26, 12)))).toBe('2026-10-26');
  });

  it('calculates with days, months and minutes', () => {
    expect(toIsoDate(addDays(friday, 3))).toBe('2026-11-02');
    expect(toIsoDate(addMonths(friday, 3))).toBe('2027-01-01');
    expect(toIsoDate(startOfMonth(friday))).toBe('2026-10-01');
    expect(formatTime(addMinutes(friday, 60))).toBe('22:05');
    expect(startOfDay(friday).getHours()).toBe(0);
    expect(friday.getHours()).toBe(21); // the input is not changed
  });

  it('gives short weekday names', () => {
    expect(weekdayShort(friday)).toBe('Fri');
  });
});
