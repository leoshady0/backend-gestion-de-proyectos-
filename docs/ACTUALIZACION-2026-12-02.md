# Actualización 2026-12-02

## Cambios de esta entrega
- Unidades de negocio y ubicaciones físicas administrables para proyectos.
- Tareas y subtareas, con estados, fechas y validación de cierre.
- Edición de gastos sin perder comprobantes, pagos ni descuentos.
- Pagos parciales y saldo por gasto.
- Gastos en PYG o USD; conversión independiente por emisión y por cada pago.
- Cotización automática de venta USD de Cambios Chaco por fecha, con caché y actualización diaria.
- Visor de facturas PDF dentro de la interfaz.
- Descuentos por importe, porcentaje o cantidad utilizada.
- Importación de cronogramas PDF con revisión de rubros, nombres y fechas; creación atómica de tareas, subtareas y Gantt, evitando duplicados del mismo archivo.
- Proveedores y funcionarios como responsables, sin crear acceso externo para proveedores.

## Compatibilidad y actualización
Actualizar frontend y backend juntos. Node.js >=24. Se conservan la presentación y la integración HTTPS publicadas previamente.
Los checkouts se llaman frontend y backend en carpetas hermanas; alternativamente definir FRONTEND_DIR con la ruta absoluta a frontend/dist.
Mantener BACKEND_STATE_DIR fuera de Git y conservar la ubicación existente. PUBLIC_ORIGIN, cuando se usa, mantiene el origen HTTPS del proxy existente.
El proceso sigue escuchando en loopback. No se desplegó ni migró ningún servidor remoto.

## Migraciones nuevas
006-project-options.sql: catálogo y referencias de unidad de negocio/ubicación.
007-subtasks.sql: subtareas con versión y estado.
008-exchange-quotes.sql: cotizaciones persistidas con fuente y fecha.
009-schedule-imports.sql: inicio de tareas/subtareas y registro de importaciones.
010-supplier-assignees.sql: directorio de proveedores y asignación alternativa a funcionario.

Las migraciones pendientes se aplican al abrir la base con el backend. Antes de iniciar, detener escrituras y respaldar la base y los comprobantes según el motor utilizado. No ejecutar bootstrap ni demo sobre la instalación existente; no copiar bases de prueba. Probar primero en una copia aislada. Para revertir, detener el servicio y restaurar código y respaldo compatibles.

## Validación y límites
Se verificaron 36 pruebas en la distribución separada, incluida la integración HTTPS ya existente. Las pruebas de esta distribución se ejecutan desde backend con npm run test:all y requieren el checkout de frontend. Las verificaciones de ambos repositorios se ejecutan con npm run check.
SQLite se probó localmente; PostgreSQL y el servidor de TI requieren validación propia. No se instaló el driver pg.
La consulta histórica depende de las fechas que publique el proveedor; no se inventan cotizaciones.
La importación acepta PDF con texto seleccionable y tabla de actividades numeradas con inicio/fin, hasta 10 MB y 200 páginas; requiere revisión antes de confirmar. No incluye OCR.
El cronograma mantiene guardado manual e historial previo; el estado de una fila importada proviene de su subtarea. Sus fechas pueden editarse por separado.
Los proveedores responsables son un directorio reutilizable independiente de los nombres libres registrados en Costos.
