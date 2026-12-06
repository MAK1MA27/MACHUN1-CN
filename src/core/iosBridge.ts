interface IosMessageHandler {
  postMessage(message: { operation: string; params: Record<string, unknown> }): Promise<unknown>;
}

function iosMessageHandler(): IosMessageHandler | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { webkit?: { messageHandlers?: { machun?: IosMessageHandler } } })
    .webkit?.messageHandlers?.machun;
}

export function isIosApp(): boolean {
  return typeof iosMessageHandler()?.postMessage === "function";
}

export async function callIos<T>(operation: string, params: Record<string, unknown> = {}): Promise<T> {
  const handler = iosMessageHandler();
  if (!handler) throw new Error("无法连接 iOS 本地服务。");
  return await handler.postMessage({ operation, params }) as T;
}
