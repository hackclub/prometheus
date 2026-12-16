import { setThreadBroadcastBlocked } from "../db.js";
import { canManage } from "../perms.js";

const eph = text => ({ response_type: "ephemeral", text });

export default {
  name: "broadcast",
  async execute({ command, args, respond, context }) {
    if (!(await canManage(context.userClient, command.user_id, command.channel_id)))
      return respond(eph(":loll: You do not have permission! :P"));

    const [action] = args;
    if (action !== "block" && action !== "allow") return respond(eph("Usage: `/pro broadcast [block|allow]`"));

    await setThreadBroadcastBlocked(command.channel_id, action === "block");
    return respond(
      eph(
        action === "block"
          ? `:okay-1: Thread replies in <#${command.channel_id}> will stay in their thread.`
          : `:okay-1: Thread replies in <#${command.channel_id}> can be sent to the channel again.`,
      ),
    );
  },
};
