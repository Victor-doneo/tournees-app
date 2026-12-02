// Code retour 0 si des relectures « MAJ Urbantz » sont en attente (lancées depuis Colis non rapatriés), 1 sinon.
import { createClient } from '@supabase/supabase-js'
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) process.exit(1)
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const { count, error } = await sb.from('return_labels').select('id', { count: 'exact', head: true }).not('urbantz_recheck_at', 'is', null).is('received_at', null)
if (error) process.exit(1)
process.exit(count > 0 ? 0 : 1)
