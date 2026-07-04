export default {
    async fetch(request, env, ctx) {
      if (request.method === "OPTIONS") {
        return handleOptions(request);
      }
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }
  
      const GROQ_API_KEY = env.GROQ_API_KEY;
      if (!GROQ_API_KEY) {
        return new Response("API key not configured in environment.", { status: 500 });
      }
  
      const url = new URL(request.url);
      const targetUrl = 'https://api.groq.com/openai/v1/chat/completions';
  
      const requestBody = await request.text();
  
      const modifiedRequest = new Request(targetUrl, {
        method: request.method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${GROQ_API_KEY}`
        },
        body: requestBody
      });
  
      const response = await fetch(modifiedRequest);
      const responseBody = await response.text();
  
      const headers = new Headers(response.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  
      return new Response(responseBody, {
        status: response.status,
        headers: headers
      });
    }
  };
  
  function handleOptions(request) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,HEAD,POST,OPTIONS',
      'Access-Control-Max-Age': '86400',
    };
    if (request.headers.get('Origin') !== null && request.headers.get('Access-Control-Request-Method') !== null) {
      corsHeaders['Access-Control-Allow-Headers'] = request.headers.get('Access-Control-Request-Headers') || '';
      return new Response(null, { headers: corsHeaders });
    }
    return new Response(null, { headers: { Allow: 'GET, HEAD, POST, OPTIONS' } });
  }
