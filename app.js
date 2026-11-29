//-- Module imports -------------------------------------------------------------------------------
const express = require('express');
const path = require('path');
const expressLayouts = require('express-ejs-layouts');

//-- Internal imports -----------------------------------------------------------------------------
const db = require('./db');

//-- Constant values ------------------------------------------------------------------------------
const PORT = process.env.PORT || 3000;

//-- View engine + layouts ------------------------------------------------------------------------
const app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(expressLayouts);
app.set("layout", "layout"); // uses views/layout.ejs by default
app.use("/js", express.static(path.join(__dirname, "node_modules/bootstrap/dist/js")));
app.use("/bicons", express.static(path.join(__dirname, "node_modules/bootstrap-icons/icons")));

// Static files
app.use(express.static(path.join(__dirname, "public")));

// Body parsing (if you plan to handle forms / JSON)
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

//-- Initialize modules ---------------------------------------------------------------------------
db.init();

//-- Routes ---------------------------------------------------------------------------------------
app.get("/", (req, res) => {
  res.render("pages/index");
});

// Example secondary route
app.get("/about", (req, res) => {
  res.render("pages/home");
});

// 404 handler (simple)
app.use((req, res) => {
  res.status(404).render("pages/home");
});


//-- Begin express app ----------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Server running at port ${PORT}`);
});
