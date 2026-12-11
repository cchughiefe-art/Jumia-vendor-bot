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
      started: /^\/start(?:@\w+)?(?:\s|$)/.test(action),
      demo: action.startsWith('tools:demo'),
      whatsappStep: action === 'tools:whatsapp' ? 'number' : ['tools:verify', 'tools:resendVerify'].includes(action) ? 'code' : undefined
    });
    const context = navigation.enter(user, action);
    if (callback && typeof message.text === 'string' && Number.isInteger(message.message_id)) context.messageId = message.message_id;
    else if (!callback && sellerTools.flows.has(user) && !action.startsWith('/')) {
      context.messageId = store.get('telegramMenu:' + user)?.messageId;
    }
    return navigationContext.run(context, () => processBody(incoming));
  };
}
