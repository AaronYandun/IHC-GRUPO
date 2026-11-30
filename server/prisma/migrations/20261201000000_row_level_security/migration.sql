-- Seguridad por filas en todas las tablas.
-- En Supabase las tablas del esquema "public" pueden consultarse por su API pública. Al
-- activar RLS sin definir políticas, esa API no puede leer ni escribir nada. La aplicación
-- se conecta como dueña de las tablas, por lo que RLS no la limita.
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "print_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "revoked_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
