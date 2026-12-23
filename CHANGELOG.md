# Changelog

## 0.1.0

- Shipper API credential (Open API key) with a connection test.
- Shipper node: Order → Create, Get, Get Many (date, search and status filters) and Cancel; Product → Get and Get Many; Geography → List Countries and List Divisions; Report → Overview, Delivery Stats, Confirmation Stats, In-House Confirmation Stats and Product Performance.
- Shipper Trigger: registers its own signed webhook for order and shipment status changes, checks every delivery's signature, replaces a webhook Shipper disabled, and can add the full order.
