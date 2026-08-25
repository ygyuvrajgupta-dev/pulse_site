import { FiMapPin } from 'react-icons/fi';

const LEVELS = ['NONE', 'READ', 'WORK'];

/**
 * SiteAccessMatrix — ADMIN editor for per-site panel permissions.
 *
 * Props:
 *   sites          [{id,name,code}]        company sites
 *   panels         [{key,name}]            global panel catalog
 *   selectedSites  [siteId]                currently assigned sites
 *   permissions    [{siteId,panelKey,level}]
 *   onSelectedSites(nextArray)
 *   onPermissionsChange(nextArray)
 */
export default function SiteAccessMatrix({
  sites = [],
  panels = [],
  selectedSites = [],
  permissions = [],
  onSelectedSites,
  onPermissionsChange,
}) {
  const toggleSite = (siteId) => {
    if (selectedSites.includes(siteId)) {
      onSelectedSites(selectedSites.filter((id) => id !== siteId));
      onPermissionsChange(permissions.filter((row) => row.siteId !== siteId));
      return;
    }
    onSelectedSites([...selectedSites, siteId]);
    // Sensible defaults for a newly assigned site: Dashboard READ, rest NONE.
    onPermissionsChange([
      ...permissions,
      ...panels.map((p) => ({
        siteId,
        panelKey: p.key,
        level: p.key === 'dashboard' ? 'READ' : 'NONE',
      })),
    ]);
  };

  const setLevel = (siteId, panelKey, level) => {
    onPermissionsChange(
      permissions.map((row) =>
        row.siteId === siteId && row.panelKey === panelKey ? { ...row, level } : row
      )
    );
  };

  if (!sites.length) {
    return (
      <p className="text-sm text-gray-500 dark:text-gray-400">
        No sites exist yet — create sites first, then assign them here.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {/* Site assignment checkboxes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {sites.map((site) => (
          <label
            key={site.id}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer text-sm ${
              selectedSites.includes(site.id)
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                : 'border-gray-300 dark:border-gray-600'
            }`}
          >
            <input
              type="checkbox"
              checked={selectedSites.includes(site.id)}
              onChange={() => toggleSite(site.id)}
              className="h-4 w-4"
            />
            <FiMapPin className="w-4 h-4 text-gray-400" />
            <span className="font-medium text-gray-900 dark:text-white">{site.name}</span>
            {site.code && <span className="text-gray-400">({site.code})</span>}
          </label>
        ))}
      </div>

      {/* Permission matrix per assigned site */}
      {selectedSites.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="bg-gray-50 dark:bg-gray-700">
                <th className="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-300">Panel</th>
                {selectedSites.map((siteId) => {
                  const site = sites.find((s) => s.id === siteId);
                  return (
                    <th key={siteId} className="px-3 py-2 font-medium text-gray-700 dark:text-gray-200">
                      {site?.name || 'Site'}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {panels.map((panel) => (
                <tr key={panel.key} className="border-t border-gray-100 dark:border-gray-700">
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-300 whitespace-nowrap">
                    {panel.name}
                  </td>
                  {selectedSites.map((siteId) => {
                    const row = permissions.find(
                      (r) => r.siteId === siteId && r.panelKey === panel.key
                    );
                    return (
                      <td key={siteId} className="px-3 py-2">
                        <select
                          value={row?.level || 'NONE'}
                          onChange={(e) => setLevel(siteId, panel.key, e.target.value)}
                          className="rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-2 py-1 text-xs"
                        >
                          {LEVELS.map((level) => (
                            <option key={level} value={level}>{level}</option>
                          ))}
                        </select>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
