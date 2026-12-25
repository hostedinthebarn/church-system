import { toMs } from './dates.js';

function sameMoment(a, b) {
  return toMs(a) === toMs(b);
}

function timeMoved(prev, cur) {
  return !sameMoment(prev.startsAt, cur.startsAt) || !sameMoment(prev.endsAt, cur.endsAt);
}

function detailsChanged(prev, cur) {
  return timeMoved(prev, cur) || prev.place !== cur.place;
}

// What to do on Facebook when an event changes. Returns one of:
//   'none'            nothing
//   'post'            make the first post (for a cancelled regular service the
//                     post should read CANCELLED, from current.status)
//   'edit-updated'    edit the existing post, "Updated:" at the start
//   'edit-cancelled'  edit the existing post to "CANCELLED" (never delete)
//   'edit-postponed'  edit the existing post to "POSTPONED" (never delete);
//                     a postponed event with no new date gets no first post
//
// previous: the event before the change, or null (just created or no change)
// current:  { isPublic, isRegularService, status, startsAt, endsAt, place,
//             announceFrom, facebookOnChange? }  facebookOnChange is the
//             regular-service tick-box, on unless false
// posted:   whether the event already has a Facebook post
// now:      the current instant
// Members-only events never go to Facebook. Regular services only for a
// cancelled or moved occurrence, and only with the tick-box on.
export function facebookAction({ previous, current, posted, now }) {
  if (!current.isPublic) {
    return 'none';
  }
  const cancelledNow =
    previous !== null && current.status === 'cancelled' && previous.status !== 'cancelled';
  const postponedNow =
    previous !== null && current.status === 'postponed' && previous.status !== 'postponed';
  const off = current.status === 'cancelled' || current.status === 'postponed';

  if (current.isRegularService) {
    const relevant = cancelledNow || postponedNow || (previous !== null && timeMoved(previous, current));
    if (!relevant || current.facebookOnChange === false) {
      return 'none';
    }
    if (!posted) {
      return 'post';
    }
    if (cancelledNow) {
      return 'edit-cancelled';
    }
    return postponedNow ? 'edit-postponed' : 'edit-updated';
  }

  if (!posted) {
    const due = toMs(current.announceFrom) <= toMs(now) && toMs(current.startsAt) > toMs(now);
    return due && !off ? 'post' : 'none';
  }
  if (cancelledNow) {
    return 'edit-cancelled';
  }
  if (postponedNow) {
    return 'edit-postponed';
  }
  if (!off && previous !== null && detailsChanged(previous, current)) {
    return 'edit-updated';
  }
  return 'none';
}
