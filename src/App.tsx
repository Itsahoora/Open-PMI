import React from 'react';
import { Routes, Route } from 'react-router-dom';
import { Layout } from './components/layout';
import { Dashboard } from './pages/Dashboard';
import { Projects } from './pages/Projects';
import { TitanicProject } from './pages/TitanicProject';
import { DiabetesProject } from './pages/DiabetesProject';
import { Training } from './pages/Training';
import { Models } from './pages/Models';
import { Observatory } from './pages/Observatory';
import { Settings } from './pages/Settings';

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/titanic" element={<TitanicProject />} />
        <Route path="/projects/diabetes" element={<DiabetesProject />} />
        <Route path="/training" element={<Training />} />
        <Route path="/models" element={<Models />} />
        <Route path="/observatory" element={<Observatory />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
    </Routes>
  );
}

export default App;
