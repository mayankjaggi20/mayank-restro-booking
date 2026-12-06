-- Little Lantern: remember the tool calls behind each assistant reply, so the agent can see on the next
-- turn that it really checked availability / looked up a booking (fixes false "I hadn't checked" apologies).
-- Safe to re-run.
alter table public.messages add column if not exists tool_calls jsonb;
