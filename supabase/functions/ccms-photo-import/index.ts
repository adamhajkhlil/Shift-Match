import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  return new Response(JSON.stringify({
    error: "Paid OpenAI photo analysis is disabled. The updated ShiftMatch app reads CCMS photos locally on your phone without paid API usage."
  }), {
    status: 503,
    headers: { ...cors, "Content-Type": "application/json" }
  });
});
