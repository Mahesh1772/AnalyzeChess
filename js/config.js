// The Supabase project behind sign-in and "My games". README.md says how to set one up.
//
// Both values are meant to be public: what people can reach is decided by the rules in
// supabase/schema.sql. Never put a secret key (sb_secret_... or service_role) here.
// While either is empty, the site has no sign-in and works as it does for guests.
export const SUPABASE = {
  url: 'https://njbyawvxbfmfigowlmhw.supabase.co',
  key: 'sb_publishable_DqGZwGBDn0oDmVWPG96gKw_dVprgXFy',
  // Only the ones switched on in the project: 'google', 'github'
  providers: ['google', 'github'],
};
