---
name: inventree
description: InvenTree (MIT), the open-source inventory management system, as a reference for this platform's stores and stock side and as a system we could connect to — parts and categories, stock items in locations, batches and serials, supplier and maker parts, BoMs, build orders with stock allocation, purchase orders and receiving, all behind a REST API with a Python client. Use when working on inventory, stores, stock locations, lots, reservations, stock movements, receiving against a PO, kitting or issuing stock to a work order, excess stock, or the data model for any of these; when the user asks how other systems handle stock or wants our stock to come from or go to an inventory system; and whenever the user mentions InvenTree. It is a reference: no server is installed here.
---

# InvenTree: how an open inventory system models stock

[InvenTree](https://github.com/inventree/InvenTree) is a mature inventory system (Python / Django, web interface,
REST API, plugins). This platform has its own stock side (`/inventory`, `/operations`, `/sourcing/pos`), so InvenTree
is useful in two ways: as a worked-out model to check ours against, and as a system a factory may already run that
we could read stock from.

Documentation: <https://docs.inventree.org>. A public demo is linked from the repository's README.

## Not installed, on purpose

InvenTree is a server with its own database and background worker, normally run with Docker. This machine has no
Docker, and its Postgres port is already shared by two projects, so a second database server here would risk the
data we have. If the user wants to try it, use the public demo, or agree a separate machine first.

## Their model beside ours

| InvenTree | What it holds | Ours (prisma/schema.prisma) |
| --- | --- | --- |
| Part, PartCategory, parameters | What a thing is; templates and variants; flags for purchaseable, assembly, component, trackable | Part, Category, Parameter, PartParameter, Package |
| ManufacturerPart, SupplierPart, price breaks | The maker's number, and each supplier's number, pack size and price ladder for it | Manufacturer, Supplier, Offer, PriceHistory |
| StockLocation (a tree) | Warehouse, room, rack, bin | Warehouse |
| StockItem | A quantity of one part in one place, with batch, serial, status, expiry, and where it came from | InventoryLot |
| Stock tracking entries | Every add, remove, move, count, with who and why | StockMovement |
| BomItem | Parent, sub-part, quantity, reference, optional, substitutes | Bom, BomRevision, BomLine, Alternate |
| Build order, allocations, outputs | Make N of an assembly: reserve stock per line, consume it, book the finished units | WorkOrder, Reservation |
| Purchase order, line items, receive | Order from a supplier and receive lines into a location as stock items | PurchaseOrderDraft, PurchaseOrderLine |
| Sales order, shipments | Customer orders shipped from stock | CustomerQuote is the nearest; we have no shipments |

Questions their model answers that are worth asking of ours when that area is touched: can one lot be split and
moved with its history kept; is stock reserved for a work order invisible to other work orders; does receiving a PO
line create the lot and the movement in one step; are substitutes allowed per BoM line or only per part; is a count
correction a movement with a reason.

## If we connect to an InvenTree server

- The API documents itself on every instance at `/api-doc/`; read it there for the exact paths and fields of that
  version instead of relying on memory.
- Sign-in is by token (or user and password, or OAuth2). The Python client is `pip install inventree`:
  `from inventree.api import InvenTreeAPI`, `from inventree.part import Part`, `from inventree.stock import StockItem`,
  configured by `INVENTREE_API_HOST` and `INVENTREE_API_TOKEN`. From our TypeScript, call the REST API directly.
- Build it as CLAUDE.md requires of any outside system: an adapter interface with a mock adapter that works with
  no server, the host and token read from `.env` (added to `.env.example`, never hard-coded or printed), and a test.
- Our stock stays first in the sourcing order; an InvenTree server would be one more source of "our stock", not a
  replacement for the catalogue or the distributors.
- Reading comes first. Writing stock back into someone's inventory system changes their records: confirm with the
  user before any write is built or run.

## Rules

- Never invent stock. A part the server does not hold shows as none.
- No customer or project names in requests; part numbers and quantities only.
- A change to our data model goes through a planned phase and a migration made the safe way (`prisma migrate
  status`, a dump first; never a shadow database or a reset on the dev database).
