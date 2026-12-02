# Responsables externos de tareas y subtareas

El selector Responsable ofrece funcionarios y proveedores. Para agregar un proveedor se usa la opción Registrar proveedor y se escribe su nombre; luego queda disponible en las siguientes asignaciones. El alta no crea una cuenta ni concede acceso a la aplicación. Los administradores y responsables de proyecto pueden registrarlos y asignarlos; Gerencia puede consultar.

GET /api/suppliers devuelve id y nombre con sesión iniciada. POST /api/suppliers recibe name y exige rol editor y CSRF; los nombres equivalentes por mayúsculas y espacios reutilizan el mismo registro, incluso con altas simultáneas.

Tareas y subtareas conservan owner_id para funcionarios y agregan supplier_id para proveedores. Solo uno puede estar asignado. Para cambiar de tipo en un PATCH hay que enviar también null para el campo anterior. Los controles de versión y permisos se conservan. La migración 010 es aditiva: no modifica las asignaciones existentes. Las tarjetas y el informe de cierre indican el tipo de responsable.

El directorio de proveedores responsables es independiente de los nombres libres de proveedores registrados en costos. Esta versión no crea accesos externos ni notificaciones a proveedores.

Validación: node --test scripts/test-supplier-assignees.mjs (incluido en test:backend).
