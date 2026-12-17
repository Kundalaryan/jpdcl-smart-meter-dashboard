(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.JpdclTariff = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function daysInMonth(ym) {
    const [y, m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  /**
   * Maps a daily usage interval date (D 00:00 -> D+1 00:00) to either its
   * calendar month or JPDCL's bill cycle month (last day of M-1 -> last day of M).
   */
  function billMonthForDate(isoDate, cycleMode = 'jpdcl') {
    if (cycleMode !== 'jpdcl') return isoDate.slice(0, 7);
    const [y, m, d] = isoDate.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d === lastDay) {
      return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    }
    return isoDate.slice(0, 7);
  }

  /**
   * Returns JPDCL domestic slab rates and fixed rate per kW for a given YYYY-MM.
   * Revised JERC tariff took effect from 2026-09 (verified against AUG-NOV 2026 bills).
   */
  function tariffRatesForMonth(ym = '2026-09') {
    if (ym < '2026-09') {
      return { r1: 2.30, r2: 4.00, r3: 4.35, fixedPerKw: 8 };
    }
    return { r1: 2.45, r2: 4.20, r3: 4.60, fixedPerKw: 10 };
  }

  function rawSlabEnergyCharge(units, ym = '2026-09') {
    if (units <= 0) return 0;
    const { r1, r2, r3 } = tariffRatesForMonth(ym);
    let cost = Math.min(units, 200) * r1;
    if (units > 200) cost += Math.min(units - 200, 200) * r2;
    if (units > 400) cost += (units - 400) * r3;
    return cost;
  }

  /**
   * Progressive JPDCL domestic slab energy charge for a given cumulative monthly kWh.
   */
  function slabEnergyCharge(units, ym = '2026-09') {
    return round2(rawSlabEnergyCharge(units, ym));
  }

  function slabBreakdown(units, ym = '2026-09') {
    const safe = Math.max(0, units || 0);
    const { r1, r2, r3 } = tariffRatesForMonth(ym);
    const slab1Units = round2(Math.min(safe, 200));
    const slab2Units = round2(Math.max(0, Math.min(safe - 200, 200)));
    const slab3Units = round2(Math.max(0, safe - 400));

    const slab1Cost = round2(slab1Units * r1);
    const slab2Cost = round2(slab2Units * r2);
    const slab3Cost = round2(slab3Units * r3);

    let currentTier = 1;
    let nextThreshold = 200;
    let unitsToNext = round2(200 - safe);
    if (safe > 400) {
      currentTier = 3;
      nextThreshold = null;
      unitsToNext = 0;
    } else if (safe > 200) {
      currentTier = 2;
      nextThreshold = 400;
      unitsToNext = round2(400 - safe);
    }

    return {
      slab1Units,
      slab1Cost,
      slab2Units,
      slab2Cost,
      slab3Units,
      slab3Cost,
      totalEnergyCost: round2(slab1Cost + slab2Cost + slab3Cost),
      currentTier,
      nextThreshold,
      unitsToNext,
    };
  }

  /**
   * Computes daily energy, fixed demand, prepaid rebate, and duty-inclusive totals.
   * Uses unrounded cumulative slab deltas so daily totals reconcile with monthly bills.
   */
  function computePricedDays(daily, {
    mode = 'jpdcl-prepaid',
    cycleMode = 'jpdcl',
    flatRate = 0,
    loadKw = 0,
    dutyPct = 0,
  } = {}) {
    const isJpdcl = mode !== 'flat';
    const rebateMul = mode === 'jpdcl-prepaid' ? 0.98 : 1;
    const dutyMul = 1 + Math.max(0, dutyPct) / 100;
    const safeFlat = Math.max(0, flatRate);
    const safeLoad = Math.max(0, loadKw);
    const monthCum = new Map();

    return daily.map((d) => {
      const ym = billMonthForDate(d.date, cycleMode);
      const prevUnits = monthCum.get(ym) || 0;
      const nextUnits = prevUnits + d.kwh;
      monthCum.set(ym, nextUnits);

      let energyCost;
      let fixedCostDay = 0;
      let rebateDay = 0;
      if (isJpdcl) {
        energyCost = rawSlabEnergyCharge(nextUnits, ym) - rawSlabEnergyCharge(prevUnits, ym);
        const { fixedPerKw } = tariffRatesForMonth(ym);
        fixedCostDay = (safeLoad * fixedPerKw) / 30;
        rebateDay = energyCost * (rebateMul - 1);
      } else {
        energyCost = d.kwh * safeFlat;
      }

      const totalCost = (energyCost + fixedCostDay + rebateDay) * dutyMul;
      return {
        ...d,
        month: ym,
        monthCumKwh: nextUnits,
        energyCost,
        fixedCostDay,
        rebateDay,
        totalCost,
      };
    });
  }

  return {
    round2,
    daysInMonth,
    billMonthForDate,
    tariffRatesForMonth,
    rawSlabEnergyCharge,
    slabEnergyCharge,
    slabBreakdown,
    computePricedDays,
  };
}));
