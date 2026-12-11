import { orderStatus } from './status.js';

export function decideShipmentEvents({ previous, states, oldStates, same }) {
  const removed = states.filter(item => item.status === 'CANCELED');
  const oldRemoved = oldStates.filter(item => orderStatus(item.status) === 'CANCELED');
  const cancellationChanged =
    JSON.stringify(removed.map(item => item.id)) !== JSON.stringify(oldRemoved.map(item => item.id));
  const hadReadyAlert = Boolean(
    previous?.readyAlerted ||
    previous?.history?.some(event =>
      event.states.some(item => orderStatus(item.status) === 'READY_TO_SHIP')),
  );
  const readyTransition = Boolean(
    previous && !hadReadyAlert && states.some(item => item.status === 'READY_TO_SHIP'),
  );
  const cancellationEvent = Boolean(
    removed.length &&
    (!previous || cancellationChanged || (same && (previous.lastUpdate === 'cancellation' || !previous.updatesVersion))),
  );
  const hadCancellation = Boolean(
    previous?.history?.some(event =>
      event.states.some(item => orderStatus(item.status) === 'CANCELED')),
  );
  const changedStatuses = states.filter(item =>
    oldStates.some(old => old.id === item.id && orderStatus(old.status) !== item.status),
  );
  const initialStatus = states.some(item =>
    !['PENDING', 'READY_TO_SHIP', 'UNKNOWN'].includes(item.status),
  );
  const repeatedReadyItem = Boolean(
    hadReadyAlert && changedStatuses.length &&
    changedStatuses.every(item => item.status === 'READY_TO_SHIP'),
  );
  const statusEvent = readyTransition ||
    Boolean(previous && changedStatuses.length && !repeatedReadyItem) ||
    (!previous && initialStatus) ||
    (same && previous.lastUpdate === 'status') ||
    Boolean(previous && !previous.updatesVersion && initialStatus);
  return {
    removed,
    hadReadyAlert,
    readyTransition,
    cancellationEvent,
    hadCancellation,
    statusEvent,
  };
}
