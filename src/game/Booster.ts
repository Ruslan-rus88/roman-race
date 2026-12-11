/**
 * The booster every car has: it charges for BOOSTER_RECHARGE seconds, then a
 * press gives a hard push forward for BOOSTER_TIME seconds.
 */

/** Seconds for the booster to charge */
export const BOOSTER_RECHARGE = 15;
/** Seconds of push */
export const BOOSTER_TIME = 2.6;
/** Push (m/s²): much stronger than a boost pad */
export const BOOSTER_ACCEL = 15;

export class Booster {
  /** 0..1, ready at 1 */
  charge = 0;

  get ready(): boolean {
    return this.charge >= 1;
  }

  recharge(dt: number): void {
    this.charge = Math.min(1, this.charge + dt / BOOSTER_RECHARGE);
  }

  /** Uses the charge: false when it isn't ready yet. */
  use(): boolean {
    if (!this.ready) return false;
    this.charge = 0;
    return true;
  }
}
