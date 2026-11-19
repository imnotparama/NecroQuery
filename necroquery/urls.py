"""
NecroQuery URL configuration.
"""
from django.urls import path, include
from django.views.generic import TemplateView

urlpatterns = [
    path('api/', include('stitch_engine.urls')),
    # Catch-all: serve the frontend SPA for all non-API paths
    path('', TemplateView.as_view(template_name='index.html'), name='index'),
]
