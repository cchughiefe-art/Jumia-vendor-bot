import { createHash } from 'node:crypto';
import { queueCancellation, queueOrderUpdate, activeShop } from './cancellations.js';
import { shipmentStatuses, orderStatus, shipmentDetails } from './orders/status.js';
import { decideShipmentEvents } from './orders/shipment-events.js';
export { shipmentStatuses, orderStatus, shipmentDetails } from './orders/status.js';
export function observeShipment(store, shop, orderId, number, items, now=Date.now()) {
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!activeShop(store,shop)||!uuid.test(orderId)||!Array.isArray(items) || !items.length || items.some(item=>item.shopId?.toLowerCase()!==shop.id||!uuid.test(item.id||''))) throw Error('Shipment items could not be verified for this shop');
  const states=items.map(item=>({id:item.id,status:orderStatus(item.status),tracking:item.trackingNumber||null})).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const fingerprint=createHash('sha256').update(JSON.stringify(states)).digest('hex');
  const key='shipment:'+shop.id+':'+orderId;
  return store.transaction(()=>{
    const saved=store.get(key),previous=(!saved?.owner||saved.owner===shop.owner)?saved:undefined;
    const same=previous?.fingerprint===fingerprint;
    const event={at:now,states};
    const record={...previous,owner:shop.owner,fingerprint,number,checkedAt:now,updatesVersion:2,
      sequence:same?previous.sequence:(previous?.sequence||0)+1,
      history:same?previous.history:[...(previous?.history||[]),event].slice(-20)};
    const oldStates=previous?.history?.at(-1)?.states||[];
    const decisions=decideShipmentEvents({previous,states,oldStates,same});
    const {removed,hadReadyAlert,readyTransition,cancellationEvent,hadCancellation,statusEvent}=decisions;
    record.readyAlerted=hadReadyAlert||readyTransition;
    const legacyId=previous&&!previous.updatesVersion?'shipment:'+shop.id+':'+orderId+':'+previous.sequence:undefined;
    if(cancellationEvent){
      record.cancellationId=same?previous.cancellationId:hadCancellation&&previous.updatesVersion?record.sequence:undefined;
      queueCancellation(store,shop,orderId,number,items,now,{legacyId:same?legacyId:undefined,eventId:record.cancellationId});record.lastUpdate='cancellation';
    }
    const statusKey='shipmentEvent:'+shop.id+':'+orderId+':'+record.sequence;
    if(!cancellationEvent&&statusEvent) {
      const ready=readyTransition;
      const lines=ready
        ? ['🚚 Ready to Ship · '+shop.name,'Order '+number,'Status: Ready to ship',
          ...items.map(item=>[
            item.product?.name||item.product?.sellerSku||'Item',
            item.product?.variation,
            item.product?.sellerSku?'SKU: '+item.product.sellerSku:null,
            'Qty: '+(item.quantity??1),
            'Paid: '+(item.paidPriceLocal??item.paidPrice??'Not provided'),
            shipmentStatuses[orderStatus(item.status)]||item.status||'Unknown',
            item.trackingNumber?'Tracking: '+item.trackingNumber:null
          ].filter(Boolean).join(' · ')),
          'Open Orders for the latest details.']
        : ['Jumia order update · '+shop.name,'Order '+number,'Status: '+[...new Set(states.map(item=>shipmentStatuses[item.status]||item.status))].join(', '),
          ...items.map(item=>[item.product?.name||item.product?.sellerSku||'Item',item.product?.variation,
            shipmentStatuses[orderStatus(item.status)]||item.status||'Unknown',item.trackingNumber?'Tracking: '+item.trackingNumber:null].filter(Boolean).join(' · ')),
          'Open Orders for the latest details. This update uses no order credit.'];
      queueOrderUpdate(store,shop,orderId,number,lines.join('\n').slice(0,1800),statusKey,'status',now,same?legacyId:undefined);
      record.lastUpdate='status';
    }
    store.set(key,record);
    return record;
  });
}
