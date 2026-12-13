export function createTelegramUpdateProcessor({
  navigation,
  vendorProgress,
  sellerTools,
  store,
  navigationContext,
  processBody
} = {}) {
  if (!navigation || !vendorProgress || !sellerTools || !store || !navigationContext?.run || typeof processBody !== 'function') {
    throw new TypeError('Telegram update processor dependencies are required');
  }
  return async function processTelegramUpdate(incoming) {
    const callback = incoming.callback_query, message = callback?.message || incoming.message;
    const user = String((callback?.from || message?.from)?.id);
    if (message?.chat?.type !== 'private' || String(message.chat.id) !== user) return;
    let action = callback?.data || message?.text?.trim() || '';
    if (callback && action.startsWith('nav:back:')) {
      action = navigation.follow(user, action);
      incoming = { ...incoming, callback_query: { ...callback, data: action } };
    }
    vendorProgress.observe(callback?.from || message.from, {
      started: action.startsWith('/start') && (action.length === 6 || [' ', '@'].includes(action[6])),
      demo: action.startsWith('tools:demo'),
      whatsappStep: action === 'tools:whatsapp' ? 'number' : ['tools:verify', 'tools:resendVerify'].includes(action) ? 'code' : undefined
    });
    const context = navigation.enter(user, action);
    // Product creation is the only flow that starts each next prompt beneath
    // the seller's text/photo. Other forms continue editing their active menu.
    const flows = sellerTools.flows;
    const flow = flows && typeof flows.get === 'function' ? flows.get(user) : undefined;
    const legacyCatalogFlow = flows && typeof flows.has === 'function' && flows.has(user);
    const activeFlow = flow && (!flow.expires || flow.expires > Date.now()) ? flow : undefined;
    const catalogReply = !callback && (
      activeFlow?.kind === 'catalogInput' || (!flow && legacyCatalogFlow)
    );
    const receiptFlow = !callback && Array.isArray(message.photo) && store.get('billingReceiptFlow:' + user);
    const ordinaryFormReply = !callback && !catalogReply && Boolean(activeFlow || (receiptFlow && (!receiptFlow.expires || receiptFlow.expires > Date.now())));
    if (callback && typeof message.text === 'string' && Number.isInteger(message.message_id)) {
      context.messageId = message.message_id;
    } else if (ordinaryFormReply) {
      const activeMenu = store.get('telegramMenu:' + user);
      if (Number.isInteger(activeMenu?.messageId)) context.messageId = activeMenu.messageId;
    }
    return navigationContext.run(context, () => processBody(incoming));
  };
}
