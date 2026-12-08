import "server-only";
import { SERVICE_METHODS, serviceOffMessage, serviceOn } from "@/lib/services";
import type { Method } from "../ctx";
import { getSettings } from "../state";
import { AppError } from "../util";
import { accountRpc } from "./account";
import { adminRpc } from "./admin";
import { adminDetailRpc } from "./admin-detail";
import { advisorRpc } from "./advisor";
import { monitorRpc } from "./monitor";
import { watchRpc } from "./watch";
import { authRpc } from "./auth";
import { billingRpc } from "./billing";
import { blogRpc } from "./blog";
import { campaignsRpc } from "./campaigns";
import { builderRpc } from "./builder";
import { chatRpc } from "./chat";
import { devopsRpc } from "./devops";
import { domainsRpc } from "./domains";
import { geoMethods } from "./geo";
import { aiMethods } from "./ai";
import { aiPlusMethods } from "./ai-plus";
import { aiOptRpc } from "./ai-opt";
import { assistantRpc } from "./assistant";
import { assistantBotsRpc } from "./assistant-bots";
import { inquiryMethods } from "./inquiry";
import { mailRpc } from "./mail";
import { paasRpc } from "./paas";
import { dbaasRpc } from "./dbaas";
import { dbqueryRpc } from "./dbquery";
import { explainRpc } from "./explain";
import { paasRuntimeRpc } from "./paas-runtime";
import { paasEgressRpc } from "./paas-egress";
import { paasStackRpc } from "./paas-stack";
import { paasToolsRpc } from "./paas-tools";
import { wordpressRpc } from "./wordpress";
import { notifyRpc } from "./notify";
import { provisioningRpc } from "./provisioning";
import { realDataRpc } from "./real-data";
import { serversRpc } from "./servers";
import { servicesRpc } from "./services";
import { storageRpc } from "./storage";
import { supportRpc } from "./support";
import { supportAiRpc } from "./support-ai";
import { teamRpc } from "./team";
import { vpsRpc } from "./vps";
import { vpsPanelRpc } from "./vps-panel";
import { walletRpc } from "./wallet";

/** every callable method, keyed "group.name" exactly like the client's api.group.name */
const all: Record<string, Method> = { ...authRpc, ...serversRpc, ...servicesRpc, ...domainsRpc, ...billingRpc, ...supportRpc, ...accountRpc, ...adminRpc, ...teamRpc, ...chatRpc, ...blogRpc, ...devopsRpc, ...paasRpc, ...dbaasRpc, ...paasRuntimeRpc, ...paasEgressRpc, ...paasToolsRpc, ...paasStackRpc, ...inquiryMethods, ...geoMethods, ...aiMethods, ...aiPlusMethods, ...aiOptRpc, ...wordpressRpc, ...notifyRpc, ...storageRpc, ...mailRpc, ...vpsRpc, ...vpsPanelRpc, ...walletRpc, ...provisioningRpc, ...builderRpc, ...adminDetailRpc, ...assistantRpc, ...assistantBotsRpc, ...explainRpc, ...supportAiRpc, ...advisorRpc, ...monitorRpc, ...watchRpc, ...dbqueryRpc, ...realDataRpc, ...campaignsRpc };

/* A service the owner switched off (admin › تنظیمات › «سرویس‌های قابل فروش») takes nothing new from customers, by
   whatever door the call comes in: the panel, the REST API, MCP, the assistant or the builder. Staff are not stopped.
   Calls one method makes to another inside the server (an app template creating its database) are not counted again. */
const gated = (name: string, m: Method): Method => {
  const service = SERVICE_METHODS[name];
  if (!service) return m;
  return { ...m, run: async (ctx, args) => {
    if (ctx.auth?.user.role !== "admin" && !serviceOn((await getSettings(ctx.db)).services, service)) throw new AppError(serviceOffMessage(service), 403);
    return m.run(ctx, args);
  } };
};
export const registry: Record<string, Method> = Object.fromEntries(Object.entries(all).map(([k, m]) => [k, gated(k, m)]));
