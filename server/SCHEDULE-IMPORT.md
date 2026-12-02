# Importación de cronogramas PDF

Dentro de un proyecto, abrir Tareas → Importar cronograma PDF. El administrador o responsable selecciona el archivo, revisa los rubros, nombres y fechas, desmarca las actividades que no correspondan y confirma.

La lectura ocurre en el navegador con PDF.js local. El archivo no se envía a proveedores externos ni se almacena como comprobante. Se admiten PDFs con texto seleccionable, filas numeradas y dos columnas de fecha (día/mes/año o ISO), hasta 10 MB y 200 páginas. Los documentos escaneados requieren una versión con texto. No se interpretan colores o barras como estados de avance.

Cada rubro crea una tarea; sus actividades crean subtareas y filas vinculadas del Gantt. Todas comienzan por hacer. Los estados de las filas vinculadas provienen de las subtareas. Las fechas del Gantt y de las tareas pueden editarse por separado después de importar. El usuario decide si programa únicamente de lunes a viernes. La importación conserva las actividades existentes y añade un guardado al historial normal del cronograma.

POST /api/projects/:id/schedule-imports recibe project_version, source_name, source_hash SHA-256, weekdays y groups. Cada grupo contiene code, name y activities; cada actividad contiene code, name, start_date y end_date. Requiere sesión, CSRF y rol editor. La operación completa se ejecuta en una sola transacción, valida fechas/tamaño y registra auditoría. Un mismo hash de archivo por proyecto es idempotente: no vuelve a importar ni sustituye las correcciones ya guardadas. Para agregar actividades posteriormente, usar un archivo actualizado o la edición manual.

La migración 009 agrega inicio de tareas/subtareas y el registro de importaciones. Los PDFs reales y sus datos de ejemplo pertenecen a la base local, nunca al repositorio.

Verificación: node --test scripts/test-schedule-import.mjs (incluido en npm run test:backend).
